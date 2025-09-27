// backend/session/SessionManager.js

import {
  SessionData,
  USER_STATES,
  SESSION_EVENTS,
  TIMEOUT_CONFIG,
  SESSION_PRIORITIES,
} from "./sessionTypes.js";

/**
 * SessionManager
 *
 * Core session management system that handles:
 * - Session lifecycle (create, update, destroy)
 * - Timeout mechanisms
 * - Multiple connection handling
 * - Session validation and cleanup
 * - State management
 * - Statistics and monitoring
 */
export class SessionManager {
  constructor(logger, eventEmitter = null) {
    this.logger = logger;
    this.eventEmitter = eventEmitter;

    // Core storage
    this.sessions = new Map(); // sessionId -> SessionData
    this.socketToSession = new Map(); // socketId -> sessionId
    this.userToSession = new Map(); // userId -> sessionId (for reconnections)
    this.reconnectionTokens = new Map(); // token -> sessionId

    // State tracking
    this.sessionsByState = new Map(); // state -> Set of sessionIds
    this.waitingQueue = []; // Array of sessionIds waiting for match

    // Cleanup and maintenance
    this.cleanupInterval = null;
    this.heartbeatInterval = null;
    this.statistics = {
      totalSessions: 0,
      activeSessions: 0,
      expiredSessions: 0,
      cleanedSessions: 0,
      averageSessionTime: 0,
      peakConcurrentSessions: 0,
    };

    // Initialize state tracking
    Object.values(USER_STATES).forEach((state) => {
      this.sessionsByState.set(state, new Set());
    });

    // Start background processes
    this.startCleanupProcess();
    this.startHeartbeatProcess();

    this.logger.info("SessionManager initialized", {
      timeouts: TIMEOUT_CONFIG,
      initialStates: Object.keys(USER_STATES).length,
    });
  }

  /**
   * Create a new session
   */
  createSession(socketId, connectionInfo = {}) {
    try {
      // Check if socket already has a session
      if (this.socketToSession.has(socketId)) {
        this.logger.warning("Attempt to create session for existing socket", {
          socketId,
        });
        return this.getSessionBySocketId(socketId);
      }

      // Create new session
      const session = new SessionData(socketId, connectionInfo);

      // Store session
      this.sessions.set(session.id, session);
      this.socketToSession.set(socketId, session.id);
      this.userToSession.set(session.userId, session.id);
      this.reconnectionTokens.set(session.reconnectionToken, session.id);

      // Add to state tracking
      this.addToStateTracking(session.id, session.state);

      // Update statistics
      this.statistics.totalSessions++;
      this.statistics.activeSessions++;
      this.statistics.peakConcurrentSessions = Math.max(
        this.statistics.peakConcurrentSessions,
        this.statistics.activeSessions
      );

      // Set up session timeout
      this.setupSessionTimeout(session);

      // Emit event
      this.emitEvent(SESSION_EVENTS.CREATED, {
        sessionId: session.id,
        socketId,
        userId: session.userId,
        timestamp: new Date(),
      });

      this.logger.info("Session created", {
        sessionId: session.id,
        socketId,
        userId: session.userId,
        totalSessions: this.sessions.size,
      });

      return session;
    } catch (error) {
      this.logger.error("Error creating session", { socketId, error });
      throw error;
    }
  }

  /**
   * Get session by socket ID
   */
  getSessionBySocketId(socketId) {
    const sessionId = this.socketToSession.get(socketId);
    return sessionId ? this.sessions.get(sessionId) : null;
  }

  /**
   * Get session by session ID
   */
  getSession(sessionId) {
    return this.sessions.get(sessionId);
  }

  /**
   * Get session by user ID (for reconnections)
   */
  getSessionByUserId(userId) {
    const sessionId = this.userToSession.get(userId);
    return sessionId ? this.sessions.get(sessionId) : null;
  }

  /**
   * Handle reconnection using token
   */
  reconnectSession(reconnectionToken, newSocketId, connectionInfo = {}) {
    try {
      const sessionId = this.reconnectionTokens.get(reconnectionToken);
      if (!sessionId) {
        this.logger.warning("Invalid reconnection token", {
          reconnectionToken,
          newSocketId,
        });
        return null;
      }

      const session = this.sessions.get(sessionId);
      if (!session) {
        this.logger.warning("Session not found for reconnection token", {
          sessionId,
          newSocketId,
        });
        this.reconnectionTokens.delete(reconnectionToken);
        return null;
      }

      // Check if reconnection window is still valid
      const timeSinceLastActivity = Date.now() - session.lastActivity.getTime();
      if (timeSinceLastActivity > TIMEOUT_CONFIG.RECONNECTION_WINDOW) {
        this.logger.info("Reconnection window expired", {
          sessionId,
          timeSince: timeSinceLastActivity,
        });
        return null;
      }

      // Add new connection to existing session
      session.addConnection(newSocketId, connectionInfo);
      this.socketToSession.set(newSocketId, sessionId);

      // Update session priority
      session.priority = SESSION_PRIORITIES.RETURNING;
      session.setState(USER_STATES.IDLE, "reconnected");

      this.logger.info("Session reconnected", {
        sessionId: session.id,
        newSocketId,
        userId: session.userId,
        connectionsCount: session.connections.size,
      });

      return session;
    } catch (error) {
      this.logger.error("Error during reconnection", {
        reconnectionToken,
        newSocketId,
        error,
      });
      throw error;
    }
  }

  /**
   * Update session state
   */
  updateSessionState(sessionId, newState, reason = "") {
    const session = this.sessions.get(sessionId);
    if (!session) {
      this.logger.warning("Attempt to update non-existent session", {
        sessionId,
      });
      return false;
    }

    const previousState = session.state;

    // Remove from old state tracking
    this.removeFromStateTracking(sessionId, previousState);

    // Update session state
    session.setState(newState, reason);

    // Add to new state tracking
    this.addToStateTracking(sessionId, newState);

    // Handle specific state changes
    this.handleStateChange(session, previousState, newState);

    // Emit event
    this.emitEvent(SESSION_EVENTS.STATE_CHANGED, {
      sessionId,
      previousState,
      newState,
      reason,
      timestamp: new Date(),
    });

    this.logger.info("Session state updated", {
      sessionId,
      previousState,
      newState,
      reason,
    });

    return true;
  }

  /**
   * Handle specific state changes
   */
  handleStateChange(session, previousState, newState) {
    switch (newState) {
      case USER_STATES.WAITING:
        this.addToWaitingQueue(session.id);
        session.matchingStartedAt = new Date();
        break;

      case USER_STATES.MATCHED:
      case USER_STATES.CHATTING_TEXT:
      case USER_STATES.CHATTING_VOICE:
      case USER_STATES.CHATTING_VIDEO:
        this.removeFromWaitingQueue(session.id);
        break;

      case USER_STATES.DISCONNECTING:
        this.removeFromWaitingQueue(session.id);
        break;
    }
  }

  /**
   * Update session activity (heartbeat)
   */
  updateSessionActivity(sessionId, activityType = "general") {
    const session = this.sessions.get(sessionId);
    if (!session) return false;

    session.updateHeartbeat();
    this.resetSessionTimeout(session);

    // Update activity-specific counters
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

    return true;
  }

  /**
   * Destroy session
   */
  destroySession(sessionId, reason = "manual") {
    const session = this.sessions.get(sessionId);
    if (!session) {
      this.logger.warning("Attempt to destroy non-existent session", {
        sessionId,
      });
      return false;
    }

    // Mark as inactive
    session.isActive = false;

    // Remove from all tracking
    this.removeFromStateTracking(sessionId, session.state);
    this.removeFromWaitingQueue(sessionId);

    // Remove all socket mappings
    session.connections.forEach((_, socketId) => {
      this.socketToSession.delete(socketId);
    });

    // Remove from maps
    this.sessions.delete(sessionId);
    this.userToSession.delete(session.userId);
    this.reconnectionTokens.delete(session.reconnectionToken);

    // Clear timeouts
    if (session.timeoutId) clearTimeout(session.timeoutId);
    if (session.heartbeatTimeoutId) clearTimeout(session.heartbeatTimeoutId);

    // Update statistics
    this.statistics.activeSessions--;
    this.statistics.cleanedSessions++;

    // Calculate session time for averages
    const sessionTime = Date.now() - session.createdAt.getTime();
    this.updateAverageSessionTime(sessionTime);

    // Emit event
    this.emitEvent(SESSION_EVENTS.DESTROYED, {
      sessionId: session.id,
      userId: session.userId,
      reason,
      sessionTime,
      timestamp: new Date(),
    });

    this.logger.info("Session destroyed", {
      sessionId: session.id,
      userId: session.userId,
      reason,
      sessionTime,
      activeSessions: this.statistics.activeSessions,
    });

    return true;
  }

  /**
   * Handle socket disconnection
   */
  handleSocketDisconnection(socketId, reason = "unknown") {
    const sessionId = this.socketToSession.get(socketId);
    if (!sessionId) {
      this.logger.debug("Socket disconnection for non-existent session", {
        socketId,
      });
      return;
    }

    const session = this.sessions.get(sessionId);
    if (!session) return;

    // Remove this specific connection
    const noConnectionsLeft = session.removeConnection(socketId);
    this.socketToSession.delete(socketId);

    if (noConnectionsLeft) {
      // No connections left - mark for cleanup but allow reconnection window
      session.setState(
        USER_STATES.DISCONNECTED,
        `socket disconnected: ${reason}`
      );

      // Set reconnection timeout
      setTimeout(() => {
        if (session.connections.size === 0) {
          this.destroySession(sessionId, "reconnection_timeout");
        }
      }, TIMEOUT_CONFIG.RECONNECTION_WINDOW);
    } else {
      // Still has other connections
      this.logger.info(
        "Socket disconnected but session has other connections",
        {
          sessionId,
          socketId,
          remainingConnections: session.connections.size,
        }
      );
    }
  }

  /**
   * Session validation middleware
   */
  validateSession(sessionId, requiredState = null) {
    const session = this.sessions.get(sessionId);

    if (!session) {
      return { valid: false, reason: "session_not_found" };
    }

    if (!session.isValid) {
      return { valid: false, reason: "session_invalid" };
    }

    if (!session.isActive) {
      return { valid: false, reason: "session_inactive" };
    }

    if (session.isExpired()) {
      return { valid: false, reason: "session_expired" };
    }

    if (requiredState && session.state !== requiredState) {
      return {
        valid: false,
        reason: "invalid_state",
        currentState: session.state,
        requiredState,
      };
    }

    return { valid: true, session };
  }

  /**
   * Get sessions by state
   */
  getSessionsByState(state) {
    const sessionIds = this.sessionsByState.get(state) || new Set();
    return Array.from(sessionIds)
      .map((id) => this.sessions.get(id))
      .filter((session) => session && session.isActive);
  }

  /**
   * Get waiting queue
   */
  getWaitingQueue() {
    return this.waitingQueue
      .map((id) => this.sessions.get(id))
      .filter(
        (session) =>
          session && session.isActive && session.state === USER_STATES.WAITING
      );
  }

  /**
   * Get session statistics
   */
  getStatistics() {
    const activeStates = {};
    this.sessionsByState.forEach((sessionIds, state) => {
      activeStates[state] = sessionIds.size;
    });

    return {
      ...this.statistics,
      activeSessions: this.sessions.size,
      stateDistribution: activeStates,
      waitingQueueLength: this.waitingQueue.length,
      totalMemoryUsage: this.calculateMemoryUsage(),
      uptime: process.uptime(),
    };
  }

  // Private helper methods

  addToStateTracking(sessionId, state) {
    if (!this.sessionsByState.has(state)) {
      this.sessionsByState.set(state, new Set());
    }
    this.sessionsByState.get(state).add(sessionId);
  }

  removeFromStateTracking(sessionId, state) {
    if (this.sessionsByState.has(state)) {
      this.sessionsByState.get(state).delete(sessionId);
    }
  }

  addToWaitingQueue(sessionId) {
    if (!this.waitingQueue.includes(sessionId)) {
      this.waitingQueue.push(sessionId);
    }
  }

  removeFromWaitingQueue(sessionId) {
    const index = this.waitingQueue.indexOf(sessionId);
    if (index > -1) {
      this.waitingQueue.splice(index, 1);
    }
  }

  setupSessionTimeout(session) {
    if (session.timeoutId) {
      clearTimeout(session.timeoutId);
    }

    session.timeoutId = setTimeout(() => {
      if (session.isExpired()) {
        this.destroySession(session.id, "timeout");
      }
    }, TIMEOUT_CONFIG.SESSION_IDLE);
  }

  resetSessionTimeout(session) {
    this.setupSessionTimeout(session);
  }

  startCleanupProcess() {
    this.cleanupInterval = setInterval(() => {
      this.performCleanup();
    }, TIMEOUT_CONFIG.CLEANUP_INTERVAL);

    this.logger.info("Session cleanup process started", {
      interval: TIMEOUT_CONFIG.CLEANUP_INTERVAL,
    });
  }

  performCleanup() {
    let cleanedCount = 0;
    const sessionsToClean = [];

    // Find sessions that need cleanup
    this.sessions.forEach((session, sessionId) => {
      if (session.shouldCleanup()) {
        sessionsToClean.push(sessionId);
      }
    });

    // Clean up sessions
    sessionsToClean.forEach((sessionId) => {
      this.destroySession(sessionId, "cleanup");
      cleanedCount++;
    });

    // Clean up waiting queue
    this.waitingQueue = this.waitingQueue.filter(
      (sessionId) =>
        this.sessions.has(sessionId) &&
        this.sessions.get(sessionId).state === USER_STATES.WAITING
    );

    if (cleanedCount > 0) {
      this.logger.info("Session cleanup completed", {
        cleanedSessions: cleanedCount,
        remainingSessions: this.sessions.size,
        waitingQueueCleaned: sessionsToClean.length,
      });

      this.emitEvent(SESSION_EVENTS.CLEANUP, {
        cleanedCount,
        remainingSessions: this.sessions.size,
        timestamp: new Date(),
      });
    }
  }

  startHeartbeatProcess() {
    this.heartbeatInterval = setInterval(() => {
      this.checkHeartbeats();
    }, TIMEOUT_CONFIG.HEARTBEAT_INTERVAL);

    this.logger.info("Heartbeat monitoring started", {
      interval: TIMEOUT_CONFIG.HEARTBEAT_INTERVAL,
      timeout: TIMEOUT_CONFIG.HEARTBEAT_TIMEOUT,
    });
  }

  checkHeartbeats() {
    const now = Date.now();
    let expiredCount = 0;

    this.sessions.forEach((session, sessionId) => {
      const timeSinceHeartbeat = now - session.lastHeartbeat.getTime();

      if (timeSinceHeartbeat > TIMEOUT_CONFIG.HEARTBEAT_TIMEOUT) {
        this.destroySession(sessionId, "heartbeat_timeout");
        expiredCount++;
      }
    });

    if (expiredCount > 0) {
      this.logger.warning("Sessions expired due to heartbeat timeout", {
        expiredCount,
        remainingSessions: this.sessions.size,
      });
    }
  }

  calculateMemoryUsage() {
    // Rough estimation of memory usage
    const sessionSize = 2048; // Estimated bytes per session
    return this.sessions.size * sessionSize;
  }

  updateAverageSessionTime(newSessionTime) {
    const totalTime =
      this.statistics.averageSessionTime * this.statistics.totalSessions;
    this.statistics.averageSessionTime =
      (totalTime + newSessionTime) / (this.statistics.totalSessions + 1);
  }

  emitEvent(eventName, data) {
    if (this.eventEmitter) {
      this.eventEmitter.emit(eventName, data);
    }
  }

  /**
   * Shutdown session manager gracefully
   */
  shutdown() {
    this.logger.info("Shutting down SessionManager");

    // Clear intervals
    if (this.cleanupInterval) clearInterval(this.cleanupInterval);
    if (this.heartbeatInterval) clearInterval(this.heartbeatInterval);

    // Destroy all sessions
    const sessionIds = Array.from(this.sessions.keys());
    sessionIds.forEach((sessionId) => {
      this.destroySession(sessionId, "shutdown");
    });

    this.logger.info("SessionManager shutdown completed");
  }
}
