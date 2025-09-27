// backend/matching/matchingEventHandlers.js

import { MATCHING_EVENTS } from "./MatchingManager.js";
import { USER_EVENTS, ERROR_EVENTS } from "../events/eventConstants.js";
import { USER_STATES } from "../session/sessionTypes.js";
import { SessionHelpers } from "../session/sessionMiddleware.js";

/**
 * Matching Event Handlers
 *
 * Handles all matching-related Socket.io events
 */
export class MatchingEventHandlers {
  constructor(io, matchingManager, sessionManager, logger) {
    this.io = io;
    this.matchingManager = matchingManager;
    this.sessionManager = sessionManager;
    this.logger = logger;
  }

  /**
   * Handle user starting to look for a match
   */
  handleStartMatching(socket, data = {}, acknowledgment) {
    try {
      const session = SessionHelpers.getSessionFromSocket(socket);
      if (!session) {
        const errorResponse = this.createErrorResponse(
          "NO_SESSION",
          "No active session"
        );
        if (acknowledgment) acknowledgment(errorResponse);
        return;
      }

      // Check if user is already in queue or matched
      if (this.matchingManager.isInQueue(session.id)) {
        const errorResponse = this.createErrorResponse(
          "ALREADY_IN_QUEUE",
          "Already looking for a match"
        );
        if (acknowledgment) acknowledgment(errorResponse);
        return;
      }

      const currentMatch = this.matchingManager.getActiveMatch(session.id);
      if (currentMatch) {
        const errorResponse = this.createErrorResponse(
          "ALREADY_MATCHED",
          "Already in a match"
        );
        if (acknowledgment) acknowledgment(errorResponse);
        return;
      }

      // Extract preferences from data
      const preferences = {
        interests: data.interests || [],
        language: data.language || "any",
        ageRange: data.ageRange || null,
        region: data.region || null,
        onlyText: data.onlyText || false,
        priority: 1,
      };

      // Add to matching queue
      const result = this.matchingManager.addToQueue(session.id, preferences);

      if (result.success) {
        const successResponse = this.createSuccessResponse(
          {
            position: result.position,
            queueSize: result.queueSize,
            estimatedWait: result.estimatedWait,
          },
          "Added to matching queue"
        );

        if (acknowledgment) acknowledgment(successResponse);

        // Send matching started event
        socket.emit("matching-started", {
          position: result.position,
          queueSize: result.queueSize,
          estimatedWait: result.estimatedWait,
          timestamp: new Date(),
        });

        this.logger.info("User started matching", {
          sessionId: session.id,
          position: result.position,
          preferences,
        });
      } else {
        const errorResponse = this.createErrorResponse(
          "MATCHING_FAILED",
          result.reason
        );
        if (acknowledgment) acknowledgment(errorResponse);
      }
    } catch (error) {
      this.logger.error("Error in handleStartMatching", {
        socketId: socket.id,
        error,
      });

      const errorResponse = this.createErrorResponse(
        "SERVER_ERROR",
        "Failed to start matching"
      );
      if (acknowledgment) acknowledgment(errorResponse);
    }
  }

  /**
   * Handle user stopping the search for a match
   */
  handleStopMatching(socket, data, acknowledgment) {
    try {
      const session = SessionHelpers.getSessionFromSocket(socket);
      if (!session) {
        const errorResponse = this.createErrorResponse(
          "NO_SESSION",
          "No active session"
        );
        if (acknowledgment) acknowledgment(errorResponse);
        return;
      }

      const result = this.matchingManager.removeFromQueue(
        session.id,
        "user_requested"
      );

      if (result.success) {
        const successResponse = this.createSuccessResponse(
          {
            waitTime: result.waitTime,
          },
          "Removed from matching queue"
        );

        if (acknowledgment) acknowledgment(successResponse);

        // Send matching stopped event
        socket.emit("matching-stopped", {
          waitTime: result.waitTime,
          timestamp: new Date(),
        });

        this.logger.info("User stopped matching", {
          sessionId: session.id,
          waitTime: result.waitTime,
        });
      } else {
        const errorResponse = this.createErrorResponse(
          "NOT_IN_QUEUE",
          "Not currently looking for a match"
        );
        if (acknowledgment) acknowledgment(errorResponse);
      }
    } catch (error) {
      this.logger.error("Error in handleStopMatching", {
        socketId: socket.id,
        error,
      });

      const errorResponse = this.createErrorResponse(
        "SERVER_ERROR",
        "Failed to stop matching"
      );
      if (acknowledgment) acknowledgment(errorResponse);
    }
  }

  /**
   * Handle user requesting next partner (skip current match)
   */
  handleNextPartner(socket, data, acknowledgment) {
    try {
      const session = SessionHelpers.getSessionFromSocket(socket);
      if (!session) {
        const errorResponse = this.createErrorResponse(
          "NO_SESSION",
          "No active session"
        );
        if (acknowledgment) acknowledgment(errorResponse);
        return;
      }

      const result = this.matchingManager.requestRematch(session.id);

      if (result.success) {
        const successResponse = this.createSuccessResponse(
          {
            position: result.position,
            queueSize: result.queueSize,
            estimatedWait: result.estimatedWait,
          },
          "Looking for new partner"
        );

        if (acknowledgment) acknowledgment(successResponse);

        // Send next partner event
        socket.emit("next-partner-started", {
          position: result.position,
          queueSize: result.queueSize,
          estimatedWait: result.estimatedWait,
          timestamp: new Date(),
        });

        this.logger.info("User requested next partner", {
          sessionId: session.id,
          newPosition: result.position,
        });
      } else {
        const errorResponse = this.createErrorResponse(
          "REMATCH_FAILED",
          result.reason
        );
        if (acknowledgment) acknowledgment(errorResponse);
      }
    } catch (error) {
      this.logger.error("Error in handleNextPartner", {
        socketId: socket.id,
        error,
      });

      const errorResponse = this.createErrorResponse(
        "SERVER_ERROR",
        "Failed to find next partner"
      );
      if (acknowledgment) acknowledgment(errorResponse);
    }
  }

  /**
   * Handle getting queue status
   */
  handleGetQueueStatus(socket, data, acknowledgment) {
    try {
      const session = SessionHelpers.getSessionFromSocket(socket);
      if (!session) {
        const errorResponse = this.createErrorResponse(
          "NO_SESSION",
          "No active session"
        );
        if (acknowledgment) acknowledgment(errorResponse);
        return;
      }

      const queueStatus = this.matchingManager.getQueueStatus();
      const userPosition = this.matchingManager.getQueuePosition(session.id);

      const responseData = {
        ...queueStatus,
        userPosition: userPosition > 0 ? userPosition : null,
        isInQueue: userPosition > 0,
      };

      const successResponse = this.createSuccessResponse(
        responseData,
        "Queue status retrieved"
      );
      if (acknowledgment) acknowledgment(successResponse);
    } catch (error) {
      this.logger.error("Error in handleGetQueueStatus", {
        socketId: socket.id,
        error,
      });

      const errorResponse = this.createErrorResponse(
        "SERVER_ERROR",
        "Failed to get queue status"
      );
      if (acknowledgment) acknowledgment(errorResponse);
    }
  }

  /**
   * Handle getting current match info
   */
  handleGetMatchInfo(socket, data, acknowledgment) {
    try {
      const session = SessionHelpers.getSessionFromSocket(socket);
      if (!session) {
        const errorResponse = this.createErrorResponse(
          "NO_SESSION",
          "No active session"
        );
        if (acknowledgment) acknowledgment(errorResponse);
        return;
      }

      const match = this.matchingManager.getActiveMatch(session.id);

      if (!match) {
        const errorResponse = this.createErrorResponse(
          "NO_MATCH",
          "Not currently in a match"
        );
        if (acknowledgment) acknowledgment(errorResponse);
        return;
      }

      // Get partner session info
      const partnerId = match.getOtherUser(session.id);
      const partnerSession = this.sessionManager.getSession(partnerId);

      const matchInfo = {
        matchId: match.id,
        roomId: match.roomId,
        level: match.level,
        duration: Date.now() - match.createdAt.getTime(),
        messageCount: match.messageCount,
        partner: partnerSession
          ? {
              name: partnerSession.userInfo.name,
              isAnonymous: partnerSession.userInfo.isAnonymous,
            }
          : null,
        createdAt: match.createdAt,
      };

      const successResponse = this.createSuccessResponse(
        matchInfo,
        "Match info retrieved"
      );
      if (acknowledgment) acknowledgment(successResponse);
    } catch (error) {
      this.logger.error("Error in handleGetMatchInfo", {
        socketId: socket.id,
        error,
      });

      const errorResponse = this.createErrorResponse(
        "SERVER_ERROR",
        "Failed to get match info"
      );
      if (acknowledgment) acknowledgment(errorResponse);
    }
  }

  /**
   * Handle upgrading match level (text -> voice -> video)
   */
  handleUpgradeMatch(socket, data, acknowledgment) {
    try {
      const session = SessionHelpers.getSessionFromSocket(socket);
      if (!session) {
        const errorResponse = this.createErrorResponse(
          "NO_SESSION",
          "No active session"
        );
        if (acknowledgment) acknowledgment(errorResponse);
        return;
      }

      const { level } = data; // 'voice' or 'video'

      if (!["voice", "video"].includes(level)) {
        const errorResponse = this.createErrorResponse(
          "INVALID_LEVEL",
          "Invalid upgrade level"
        );
        if (acknowledgment) acknowledgment(errorResponse);
        return;
      }

      const match = this.matchingManager.getActiveMatch(session.id);

      if (!match) {
        const errorResponse = this.createErrorResponse(
          "NO_MATCH",
          "Not currently in a match"
        );
        if (acknowledgment) acknowledgment(errorResponse);
        return;
      }

      // Update match level
      match.updateLevel(level);

      // Get partner and notify
      const partnerId = match.getOtherUser(session.id);
      const partnerSession = this.sessionManager.getSession(partnerId);

      if (partnerSession) {
        // Update session states
        const newState =
          level === "voice"
            ? USER_STATES.CHATTING_VOICE
            : USER_STATES.CHATTING_VIDEO;
        this.sessionManager.updateSessionState(
          session.id,
          newState,
          `upgraded_to_${level}`
        );
        this.sessionManager.updateSessionState(
          partnerId,
          newState,
          `partner_upgraded_to_${level}`
        );

        // Notify partner about upgrade request
        const partnerSocket = this.getSocketBySessionId(partnerId);
        if (partnerSocket) {
          partnerSocket.emit("match-upgrade-request", {
            level,
            from: session.userInfo.name,
            matchId: match.id,
            timestamp: new Date(),
          });
        }
      }

      const successResponse = this.createSuccessResponse(
        {
          level,
          matchId: match.id,
        },
        `Match upgraded to ${level}`
      );

      if (acknowledgment) acknowledgment(successResponse);

      // Send upgrade confirmation to user
      socket.emit("match-upgraded", {
        level,
        matchId: match.id,
        timestamp: new Date(),
      });

      this.logger.info("Match upgraded", {
        sessionId: session.id,
        matchId: match.id,
        level,
        partnerId,
      });
    } catch (error) {
      this.logger.error("Error in handleUpgradeMatch", {
        socketId: socket.id,
        error,
      });

      const errorResponse = this.createErrorResponse(
        "SERVER_ERROR",
        "Failed to upgrade match"
      );
      if (acknowledgment) acknowledgment(errorResponse);
    }
  }

  /**
   * Set up matching event listeners
   */
  setupMatchingEventListeners(socket) {
    // Matching control events
    socket.on("start-matching", (data, ack) =>
      this.handleStartMatching(socket, data, ack)
    );
    socket.on("stop-matching", (data, ack) =>
      this.handleStopMatching(socket, data, ack)
    );
    socket.on("next-partner", (data, ack) =>
      this.handleNextPartner(socket, data, ack)
    );

    // Information events
    socket.on("get-queue-status", (data, ack) =>
      this.handleGetQueueStatus(socket, data, ack)
    );
    socket.on("get-match-info", (data, ack) =>
      this.handleGetMatchInfo(socket, data, ack)
    );

    // Progressive features
    socket.on("upgrade-match", (data, ack) =>
      this.handleUpgradeMatch(socket, data, ack)
    );
  }

  /**
   * Handle matching manager events
   */
  setupMatchingManagerListeners() {
    this.matchingManager.eventEmitter?.on(
      MATCHING_EVENTS.MATCH_FOUND,
      (data) => {
        this.handleMatchFound(data);
      }
    );

    this.matchingManager.eventEmitter?.on(
      MATCHING_EVENTS.USER_JOINED_QUEUE,
      (data) => {
        // Broadcast queue size update to all waiting users
        this.broadcastQueueUpdate();
      }
    );

    this.matchingManager.eventEmitter?.on(
      MATCHING_EVENTS.USER_LEFT_QUEUE,
      (data) => {
        // Broadcast queue size update to all waiting users
        this.broadcastQueueUpdate();
      }
    );
  }

  /**
   * Handle when a match is found
   */
  handleMatchFound(data) {
    const { matchId, roomId, user1, user2 } = data;

    // Get sockets for both users
    const socket1 = this.getSocketBySessionId(user1);
    const socket2 = this.getSocketBySessionId(user2);

    // Get session info
    const session1 = this.sessionManager.getSession(user1);
    const session2 = this.sessionManager.getSession(user2);

    if (socket1 && session2) {
      socket1.emit("match-found", {
        matchId,
        roomId,
        partner: {
          name: session2.userInfo.name,
          isAnonymous: session2.userInfo.isAnonymous,
        },
        timestamp: new Date(),
      });

      // Join socket to room
      socket1.join(roomId);
    }

    if (socket2 && session1) {
      socket2.emit("match-found", {
        matchId,
        roomId,
        partner: {
          name: session1.userInfo.name,
          isAnonymous: session1.userInfo.isAnonymous,
        },
        timestamp: new Date(),
      });

      // Join socket to room
      socket2.join(roomId);
    }

    this.logger.info("Match found notification sent", {
      matchId,
      roomId,
      user1: user1,
      user2: user2,
    });
  }

  /**
   * Broadcast queue size update to waiting users
   */
  broadcastQueueUpdate() {
    const queueStatus = this.matchingManager.getQueueStatus();

    // Notify each user in queue of their position
    queueStatus.queue.forEach((entry) => {
      const socket = this.getSocketBySessionId(entry.sessionId);
      if (socket) {
        socket.emit("queue-position-updated", {
          position: entry.position,
          queueSize: queueStatus.queueSize,
          estimatedWait: queueStatus.estimatedWait,
          timestamp: new Date(),
        });
      }
    });
  }

  /**
   * Handle when a partner disconnects during a match
   */
  handlePartnerDisconnection(sessionId) {
    const match = this.matchingManager.getActiveMatch(sessionId);

    if (match) {
      const partnerId = match.getOtherUser(sessionId);
      const partnerSocket = this.getSocketBySessionId(partnerId);

      if (partnerSocket) {
        partnerSocket.emit("partner-disconnected", {
          matchId: match.id,
          timestamp: new Date(),
        });
      }

      // End the match
      this.matchingManager.endMatch(
        match.id,
        "partner_disconnected",
        sessionId
      );

      this.logger.info("Partner disconnection handled", {
        matchId: match.id,
        disconnectedUser: sessionId,
        partner: partnerId,
      });
    }
  }

  // Helper methods

  getSocketBySessionId(sessionId) {
    const session = this.sessionManager.getSession(sessionId);
    if (!session) return null;

    const primarySocketId = session.primaryConnection;
    return this.io.sockets.sockets.get(primarySocketId);
  }

  createErrorResponse(code, message, details = {}) {
    return {
      success: false,
      error: {
        code,
        message,
        details,
        timestamp: new Date(),
      },
    };
  }

  createSuccessResponse(data = {}, message = "Success") {
    return {
      success: true,
      data,
      message,
      timestamp: new Date(),
    };
  }
}
