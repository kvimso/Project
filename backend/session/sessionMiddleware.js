// backend/session/sessionMiddleware.js

import { USER_STATES } from "./sessionTypes.js";

/**
 * Session Middleware for Socket.io
 *
 * Provides session validation, authentication, and request processing
 * middleware for Socket.io events.
 */
export class SessionMiddleware {
  constructor(sessionManager, logger) {
    this.sessionManager = sessionManager;
    this.logger = logger;
  }

  /**
   * Socket.io connection middleware
   * Validates and sets up initial session for new connections
   */
  connectionMiddleware() {
    return (socket, next) => {
      try {
        // Extract connection information
        const connectionInfo = {
          ip: socket.handshake.address,
          userAgent: socket.handshake.headers["user-agent"],
          origin: socket.handshake.headers.origin,
          transport: socket.conn.transport.name,
          timestamp: new Date(),
        };

        // Check for reconnection token
        const reconnectionToken = socket.handshake.auth?.reconnectionToken;

        if (reconnectionToken) {
          // Attempt reconnection
          const session = this.sessionManager.reconnectSession(
            reconnectionToken,
            socket.id,
            connectionInfo
          );

          if (session) {
            socket.session = session;
            socket.sessionId = session.id;

            this.logger.info("Session reconnected via middleware", {
              sessionId: session.id,
              socketId: socket.id,
              userId: session.userId,
            });

            return next();
          }

          // Reconnection failed, create new session
          this.logger.warning("Reconnection failed, creating new session", {
            reconnectionToken,
            socketId: socket.id,
          });
        }

        // Create new session
        const session = this.sessionManager.createSession(
          socket.id,
          connectionInfo
        );
        socket.session = session;
        socket.sessionId = session.id;

        this.logger.info("New session created via middleware", {
          sessionId: session.id,
          socketId: socket.id,
          userId: session.userId,
        });

        next();
      } catch (error) {
        this.logger.error("Session middleware error", {
          socketId: socket.id,
          error: error.message,
          stack: error.stack,
        });

        next(new Error("Session initialization failed"));
      }
    };
  }

  /**
   * Event validation middleware
   * Validates session and permissions for specific events
   */
  eventMiddleware(requiredState = null, updateActivity = true) {
    return (socket, next) => {
      try {
        const sessionId = socket.sessionId;

        if (!sessionId) {
          this.logger.warning("Event without session", {
            socketId: socket.id,
            event: "unknown",
          });
          return next(new Error("No active session"));
        }

        // Validate session
        const validation = this.sessionManager.validateSession(
          sessionId,
          requiredState
        );

        if (!validation.valid) {
          this.logger.warning("Session validation failed", {
            sessionId,
            socketId: socket.id,
            reason: validation.reason,
            requiredState,
            currentState: validation.currentState,
          });

          const errorMessage = this.getValidationErrorMessage(validation);
          return next(new Error(errorMessage));
        }

        // Update session activity if requested
        if (updateActivity) {
          this.sessionManager.updateSessionActivity(sessionId);
        }

        // Attach session to socket for easy access
        socket.session = validation.session;

        next();
      } catch (error) {
        this.logger.error("Event middleware error", {
          socketId: socket.id,
          sessionId: socket.sessionId,
          error: error.message,
        });

        next(new Error("Session validation failed"));
      }
    };
  }

  /**
   * Rate limiting middleware
   * Prevents abuse by limiting event frequency per session
   */
  rateLimitMiddleware(eventType, maxEvents = 30, windowMs = 60000) {
    const eventCounts = new Map(); // sessionId -> { count, resetTime }

    return (socket, next) => {
      const sessionId = socket.sessionId;
      const now = Date.now();

      if (!sessionId) {
        return next(new Error("No active session"));
      }

      // Get or create rate limit data for this session
      let rateLimitData = eventCounts.get(sessionId);

      if (!rateLimitData || now > rateLimitData.resetTime) {
        rateLimitData = {
          count: 0,
          resetTime: now + windowMs,
        };
        eventCounts.set(sessionId, rateLimitData);
      }

      // Check if limit exceeded
      if (rateLimitData.count >= maxEvents) {
        this.logger.warning("Rate limit exceeded", {
          sessionId,
          socketId: socket.id,
          eventType,
          count: rateLimitData.count,
          maxEvents,
          resetTime: rateLimitData.resetTime,
        });

        // Mark session for potential security review
        const session = socket.session;
        if (session) {
          session.securityFlags.rateLimit = true;
          session.securityFlags.suspiciousActivity = true;
        }

        return next(
          new Error(`Rate limit exceeded for ${eventType}. Try again later.`)
        );
      }

      // Increment counter
      rateLimitData.count++;

      next();
    };
  }

  /**
   * State transition middleware
   * Validates that state transitions are allowed
   */
  stateTransitionMiddleware(fromStates, toState) {
    return (socket, next) => {
      const session = socket.session;

      if (!session) {
        return next(new Error("No active session"));
      }

      const currentState = session.state;

      // Check if current state allows this transition
      if (Array.isArray(fromStates)) {
        if (!fromStates.includes(currentState)) {
          this.logger.warning("Invalid state transition attempted", {
            sessionId: session.id,
            socketId: socket.id,
            currentState,
            allowedStates: fromStates,
            targetState: toState,
          });

          return next(
            new Error(`Cannot perform this action from state: ${currentState}`)
          );
        }
      } else if (fromStates && currentState !== fromStates) {
        return next(
          new Error(`Cannot perform this action from state: ${currentState}`)
        );
      }

      next();
    };
  }

  /**
   * Security validation middleware
   * Checks for suspicious activity and security flags
   */
  securityMiddleware() {
    return (socket, next) => {
      const session = socket.session;

      if (!session) {
        return next(new Error("No active session"));
      }

      // Check security flags
      if (session.securityFlags.suspiciousActivity) {
        this.logger.warning("Suspicious activity detected", {
          sessionId: session.id,
          socketId: socket.id,
          flags: session.securityFlags,
        });

        // Could implement additional checks here
        // For now, just log and continue
      }

      // Check report count
      if (session.securityFlags.reportCount > 3) {
        this.logger.warning("High report count for session", {
          sessionId: session.id,
          socketId: socket.id,
          reportCount: session.securityFlags.reportCount,
        });

        return next(new Error("Session temporarily restricted due to reports"));
      }

      next();
    };
  }

  /**
   * Multi-tab detection middleware
   * Handles cases where user has multiple tabs/connections
   */
  multiTabMiddleware() {
    return (socket, next) => {
      const session = socket.session;

      if (!session) {
        return next(new Error("No active session"));
      }

      // Check if this is a multi-connection session
      if (session.connections.size > 1) {
        this.logger.info("Multi-connection session detected", {
          sessionId: session.id,
          socketId: socket.id,
          totalConnections: session.connections.size,
          isPrimary: session.primaryConnection === socket.id,
        });

        // Attach multi-connection info to socket
        socket.isMultiConnection = true;
        socket.isPrimaryConnection = session.primaryConnection === socket.id;
        socket.connectionCount = session.connections.size;
      }

      next();
    };
  }

  /**
   * Cleanup middleware for session disconnection
   */
  disconnectionMiddleware() {
    return (socket) => {
      const sessionId = socket.sessionId;

      if (sessionId) {
        this.sessionManager.handleSocketDisconnection(
          socket.id,
          "client_disconnect"
        );

        this.logger.info("Socket disconnected, session cleanup initiated", {
          sessionId,
          socketId: socket.id,
        });
      }
    };
  }

  // Helper methods

  getValidationErrorMessage(validation) {
    switch (validation.reason) {
      case "session_not_found":
        return "Session not found. Please reconnect.";
      case "session_invalid":
        return "Session is invalid. Please reconnect.";
      case "session_inactive":
        return "Session is inactive. Please reconnect.";
      case "session_expired":
        return "Session has expired. Please reconnect.";
      case "invalid_state":
        return `Cannot perform this action. Current state: ${validation.currentState}`;
      default:
        return "Session validation failed. Please reconnect.";
    }
  }

  /**
   * Create middleware chain for common event validation
   */
  createEventMiddlewareChain(options = {}) {
    const {
      requiredState = null,
      allowedFromStates = null,
      targetState = null,
      updateActivity = true,
      rateLimit = null,
      requireSecurity = true,
    } = options;

    const middlewares = [];

    // Always start with basic event validation
    middlewares.push(this.eventMiddleware(requiredState, updateActivity));

    // Add multi-tab handling
    middlewares.push(this.multiTabMiddleware());

    // Add security check if required
    if (requireSecurity) {
      middlewares.push(this.securityMiddleware());
    }

    // Add rate limiting if specified
    if (rateLimit) {
      middlewares.push(
        this.rateLimitMiddleware(
          rateLimit.eventType,
          rateLimit.maxEvents,
          rateLimit.windowMs
        )
      );
    }

    // Add state transition validation if specified
    if (allowedFromStates && targetState) {
      middlewares.push(
        this.stateTransitionMiddleware(allowedFromStates, targetState)
      );
    }

    return middlewares;
  }
}

/**
 * Session Helper Functions
 * Utility functions for working with sessions in event handlers
 */
export class SessionHelpers {
  static getSessionFromSocket(socket) {
    return socket.session || null;
  }

  static getSessionIdFromSocket(socket) {
    return socket.sessionId || null;
  }

  static isSessionInState(socket, state) {
    const session = this.getSessionFromSocket(socket);
    return session ? session.state === state : false;
  }

  static canSessionTransitionTo(socket, targetState) {
    const session = this.getSessionFromSocket(socket);
    if (!session) return false;

    // Define allowed transitions (this could be expanded)
    const allowedTransitions = {
      [USER_STATES.CONNECTING]: [USER_STATES.IDLE, USER_STATES.WAITING],
      [USER_STATES.IDLE]: [USER_STATES.WAITING, USER_STATES.DISCONNECTING],
      [USER_STATES.WAITING]: [
        USER_STATES.MATCHED,
        USER_STATES.IDLE,
        USER_STATES.DISCONNECTING,
      ],
      [USER_STATES.MATCHED]: [
        USER_STATES.CHATTING_TEXT,
        USER_STATES.WAITING,
        USER_STATES.DISCONNECTING,
      ],
      [USER_STATES.CHATTING_TEXT]: [
        USER_STATES.CHATTING_VOICE,
        USER_STATES.WAITING,
        USER_STATES.DISCONNECTING,
      ],
      [USER_STATES.CHATTING_VOICE]: [
        USER_STATES.CHATTING_VIDEO,
        USER_STATES.CHATTING_TEXT,
        USER_STATES.WAITING,
        USER_STATES.DISCONNECTING,
      ],
      [USER_STATES.CHATTING_VIDEO]: [
        USER_STATES.CHATTING_VOICE,
        USER_STATES.CHATTING_TEXT,
        USER_STATES.WAITING,
        USER_STATES.DISCONNECTING,
      ],
    };

    const currentState = session.state;
    return allowedTransitions[currentState]?.includes(targetState) || false;
  }

  static updateSessionUserInfo(socket, userInfo) {
    const session = this.getSessionFromSocket(socket);
    if (session) {
      session.userInfo = { ...session.userInfo, ...userInfo };
      session.updateActivity();
      return true;
    }
    return false;
  }

  static markSessionActivity(socket, activityType = "general") {
    const session = this.getSessionFromSocket(socket);
    if (session) {
      switch (activityType) {
        case "message":
          session.features.textMessages++;
          break;
        case "voice_call":
          session.features.voiceCalls++;
          break;
        case "video_call":
          session.features.videoCalls++;
          break;
      }
      session.updateActivity();
      return true;
    }
    return false;
  }
}
