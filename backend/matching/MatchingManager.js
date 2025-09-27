// backend/matching/MatchingManager.js

import { USER_STATES } from "../session/sessionTypes.js";

/**
 * Matching Algorithm V1
 *
 * Features:
 * - FIFO (First In, First Out) queue system
 * - Basic pairing mechanism
 * - Room generation and management
 * - Queue position tracking
 * - Automatic cleanup
 * - Unmatch/rematch functionality
 */

// Matching events
export const MATCHING_EVENTS = {
  USER_JOINED_QUEUE: "user_joined_queue",
  USER_LEFT_QUEUE: "user_left_queue",
  MATCH_FOUND: "match_found",
  MATCH_CREATED: "match_created",
  MATCH_FAILED: "match_failed",
  QUEUE_POSITION_UPDATED: "queue_position_updated",
  PARTNER_DISCONNECTED: "partner_disconnected",
  REMATCH_REQUESTED: "rematch_requested",
};

// Match states
export const MATCH_STATES = {
  PENDING: "pending", // Match created, waiting for acceptance
  ACTIVE: "active", // Both users in chat
  ENDED: "ended", // Chat ended normally
  ABANDONED: "abandoned", // One user left unexpectedly
};

/**
 * Queue Entry Structure
 */
class QueueEntry {
  constructor(sessionId, preferences = {}) {
    this.sessionId = sessionId;
    this.joinedAt = new Date();
    this.priority = preferences.priority || 1;
    this.preferences = {
      ageRange: preferences.ageRange || null,
      interests: preferences.interests || [],
      language: preferences.language || "any",
      region: preferences.region || null,
      onlyText: preferences.onlyText || false,
    };
    this.position = 0;
    this.waitTime = 0;
    this.matchAttempts = 0;
    this.lastMatchAttempt = null;
  }

  updateWaitTime() {
    this.waitTime = Date.now() - this.joinedAt.getTime();
  }

  incrementMatchAttempts() {
    this.matchAttempts++;
    this.lastMatchAttempt = new Date();
  }
}

/**
 * Match Structure
 */
class Match {
  constructor(user1SessionId, user2SessionId) {
    this.id = this.generateMatchId();
    this.roomId = this.generateRoomId();
    this.user1 = user1SessionId;
    this.user2 = user2SessionId;
    this.createdAt = new Date();
    this.state = MATCH_STATES.PENDING;
    this.level = "text"; // text, voice, video
    this.messageCount = 0;
    this.duration = 0;
    this.endedAt = null;
    this.endReason = null;
  }

  generateMatchId() {
    return `match_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
  }

  generateRoomId() {
    return `room_${Date.now()}_${Math.random().toString(36).substr(2, 8)}`;
  }

  getOtherUser(sessionId) {
    return this.user1 === sessionId ? this.user2 : this.user1;
  }

  updateLevel(newLevel) {
    this.level = newLevel;
  }

  end(reason = "normal") {
    this.state = MATCH_STATES.ENDED;
    this.endedAt = new Date();
    this.endReason = reason;
    this.duration = this.endedAt.getTime() - this.createdAt.getTime();
  }
}

/**
 * MatchingManager - Main matching system
 */
export class MatchingManager {
  constructor(sessionManager, logger, eventEmitter = null) {
    this.sessionManager = sessionManager;
    this.logger = logger;
    this.eventEmitter = eventEmitter;

    // Core data structures
    this.waitingQueue = []; // Array of QueueEntry objects
    this.activeMatches = new Map(); // matchId -> Match object
    this.sessionToMatch = new Map(); // sessionId -> matchId
    this.matchToSessions = new Map(); // matchId -> [sessionId1, sessionId2]

    // Queue management
    this.queueProcessingInterval = null;
    this.queueCleanupInterval = null;

    // Statistics
    this.stats = {
      totalMatches: 0,
      activeMatches: 0,
      successfulMatches: 0,
      abandonedMatches: 0,
      averageWaitTime: 0,
      averageMatchDuration: 0,
      peakQueueSize: 0,
      currentQueueSize: 0,
    };

    // Configuration
    this.config = {
      QUEUE_PROCESSING_INTERVAL: 2000, // Process queue every 2 seconds
      CLEANUP_INTERVAL: 30000, // Cleanup every 30 seconds
      MAX_WAIT_TIME: 10 * 60 * 1000, // 10 minutes max wait
      MATCH_TIMEOUT: 30000, // 30 seconds to accept match
      PRIORITY_BOOST_TIME: 5 * 60 * 1000, // Boost priority after 5 minutes
    };

    // Start background processes
    this.startQueueProcessing();
    this.startQueueCleanup();

    this.logger.info("MatchingManager initialized", {
      config: this.config,
    });
  }

  /**
   * Add user to waiting queue
   */
  addToQueue(sessionId, preferences = {}) {
    try {
      // Check if user is already in queue
      if (this.isInQueue(sessionId)) {
        this.logger.warning("User already in queue", { sessionId });
        return { success: false, reason: "already_in_queue" };
      }

      // Check if user is already matched
      if (this.sessionToMatch.has(sessionId)) {
        this.logger.warning("User already matched", { sessionId });
        return { success: false, reason: "already_matched" };
      }

      // Get session and update state
      const session = this.sessionManager.getSession(sessionId);
      if (!session) {
        this.logger.error("Session not found for queue entry", { sessionId });
        return { success: false, reason: "session_not_found" };
      }

      // Create queue entry
      const queueEntry = new QueueEntry(sessionId, preferences);

      // Add to queue (FIFO - add to end)
      this.waitingQueue.push(queueEntry);

      // Update positions
      this.updateQueuePositions();

      // Update session state
      this.sessionManager.updateSessionState(
        sessionId,
        USER_STATES.WAITING,
        "joined_matching_queue"
      );

      // Update statistics
      this.stats.currentQueueSize = this.waitingQueue.length;
      this.stats.peakQueueSize = Math.max(
        this.stats.peakQueueSize,
        this.waitingQueue.length
      );

      // Emit event
      this.emitEvent(MATCHING_EVENTS.USER_JOINED_QUEUE, {
        sessionId,
        position: queueEntry.position,
        queueSize: this.waitingQueue.length,
        timestamp: new Date(),
      });

      this.logger.info("User added to matching queue", {
        sessionId,
        position: queueEntry.position,
        queueSize: this.waitingQueue.length,
        preferences: queueEntry.preferences,
      });

      return {
        success: true,
        position: queueEntry.position,
        queueSize: this.waitingQueue.length,
        estimatedWait: this.estimateWaitTime(),
      };
    } catch (error) {
      this.logger.error("Error adding user to queue", { sessionId, error });
      return { success: false, reason: "internal_error" };
    }
  }

  /**
   * Remove user from waiting queue
   */
  removeFromQueue(sessionId, reason = "manual") {
    try {
      const queueIndex = this.waitingQueue.findIndex(
        (entry) => entry.sessionId === sessionId
      );

      if (queueIndex === -1) {
        this.logger.debug("User not in queue for removal", { sessionId });
        return { success: false, reason: "not_in_queue" };
      }

      // Remove from queue
      const removedEntry = this.waitingQueue.splice(queueIndex, 1)[0];

      // Update positions
      this.updateQueuePositions();

      // Update session state
      this.sessionManager.updateSessionState(
        sessionId,
        USER_STATES.IDLE,
        `left_queue_${reason}`
      );

      // Update statistics
      this.stats.currentQueueSize = this.waitingQueue.length;

      // Emit event
      this.emitEvent(MATCHING_EVENTS.USER_LEFT_QUEUE, {
        sessionId,
        reason,
        waitTime: removedEntry.waitTime,
        queueSize: this.waitingQueue.length,
        timestamp: new Date(),
      });

      this.logger.info("User removed from queue", {
        sessionId,
        reason,
        waitTime: removedEntry.waitTime,
        queueSize: this.waitingQueue.length,
      });

      return { success: true, waitTime: removedEntry.waitTime };
    } catch (error) {
      this.logger.error("Error removing user from queue", { sessionId, error });
      return { success: false, reason: "internal_error" };
    }
  }

  /**
   * Get user's queue position
   */
  getQueuePosition(sessionId) {
    const queueEntry = this.waitingQueue.find(
      (entry) => entry.sessionId === sessionId
    );
    return queueEntry ? queueEntry.position : -1;
  }

  /**
   * Check if user is in queue
   */
  isInQueue(sessionId) {
    return this.waitingQueue.some((entry) => entry.sessionId === sessionId);
  }

  /**
   * Process queue for matches - FIFO algorithm
   */
  processQueue() {
    try {
      if (this.waitingQueue.length < 2) {
        return; // Need at least 2 people to match
      }

      // Update wait times
      this.waitingQueue.forEach((entry) => entry.updateWaitTime());

      // Apply priority boosts for long waiters
      this.applyPriorityBoosts();

      // Sort by priority (higher first), then by join time (FIFO)
      this.waitingQueue.sort((a, b) => {
        if (a.priority !== b.priority) {
          return b.priority - a.priority; // Higher priority first
        }
        return a.joinedAt.getTime() - b.joinedAt.getTime(); // Earlier first
      });

      // Try to match users
      const matchedPairs = [];
      const remainingQueue = [...this.waitingQueue];

      while (remainingQueue.length >= 2) {
        const user1 = remainingQueue.shift();

        // Find best match for user1 (simple FIFO for V1)
        const user2 = remainingQueue.shift();

        if (user1 && user2) {
          const matchResult = this.attemptMatch(user1, user2);

          if (matchResult.success) {
            matchedPairs.push({
              user1: user1.sessionId,
              user2: user2.sessionId,
              match: matchResult.match,
            });

            // Remove from queue
            this.waitingQueue = this.waitingQueue.filter(
              (entry) =>
                entry.sessionId !== user1.sessionId &&
                entry.sessionId !== user2.sessionId
            );
          } else {
            // If match failed, put user2 back in queue
            remainingQueue.unshift(user2);
            user1.incrementMatchAttempts();
            remainingQueue.unshift(user1);
          }
        }
      }

      // Update queue positions
      this.updateQueuePositions();

      // Process successful matches
      matchedPairs.forEach(({ user1, user2, match }) => {
        this.processSuccessfulMatch(match, user1, user2);
      });

      if (matchedPairs.length > 0) {
        this.logger.info("Queue processing completed", {
          matchesCreated: matchedPairs.length,
          remainingInQueue: this.waitingQueue.length,
        });
      }
    } catch (error) {
      this.logger.error("Error processing queue", error);
    }
  }

  /**
   * Attempt to match two users
   */
  attemptMatch(user1Entry, user2Entry) {
    try {
      // Get sessions
      const session1 = this.sessionManager.getSession(user1Entry.sessionId);
      const session2 = this.sessionManager.getSession(user2Entry.sessionId);

      if (!session1 || !session2) {
        return { success: false, reason: "session_not_found" };
      }

      // Check if sessions are still valid and waiting
      if (
        session1.state !== USER_STATES.WAITING ||
        session2.state !== USER_STATES.WAITING
      ) {
        return { success: false, reason: "invalid_state" };
      }

      // For V1, we'll do basic compatibility check (can be expanded later)
      const isCompatible = this.checkCompatibility(user1Entry, user2Entry);

      if (!isCompatible) {
        return { success: false, reason: "incompatible" };
      }

      // Create match
      const match = new Match(user1Entry.sessionId, user2Entry.sessionId);

      // Store match
      this.activeMatches.set(match.id, match);
      this.sessionToMatch.set(user1Entry.sessionId, match.id);
      this.sessionToMatch.set(user2Entry.sessionId, match.id);
      this.matchToSessions.set(match.id, [
        user1Entry.sessionId,
        user2Entry.sessionId,
      ]);

      // Update statistics
      this.stats.totalMatches++;
      this.stats.activeMatches++;

      return { success: true, match };
    } catch (error) {
      this.logger.error("Error attempting match", {
        user1: user1Entry.sessionId,
        user2: user2Entry.sessionId,
        error,
      });
      return { success: false, reason: "internal_error" };
    }
  }

  /**
   * Check compatibility between two users (V1 - basic)
   */
  checkCompatibility(user1Entry, user2Entry) {
    // For V1, basic compatibility checks

    // Both users want text-only vs one wants voice/video
    if (user1Entry.preferences.onlyText && !user2Entry.preferences.onlyText) {
      return false;
    }
    if (!user1Entry.preferences.onlyText && user2Entry.preferences.onlyText) {
      return false;
    }

    // Language compatibility (if specified)
    if (
      user1Entry.preferences.language !== "any" &&
      user2Entry.preferences.language !== "any" &&
      user1Entry.preferences.language !== user2Entry.preferences.language
    ) {
      return false;
    }

    // Don't match same user (shouldn't happen, but safety check)
    if (user1Entry.sessionId === user2Entry.sessionId) {
      return false;
    }

    return true;
  }

  /**
   * Process successful match
   */
  processSuccessfulMatch(match, user1SessionId, user2SessionId) {
    try {
      // Update session states
      this.sessionManager.updateSessionState(
        user1SessionId,
        USER_STATES.MATCHED,
        `matched_with_${user2SessionId}`
      );
      this.sessionManager.updateSessionState(
        user2SessionId,
        USER_STATES.MATCHED,
        `matched_with_${user1SessionId}`
      );

      // Set partners in sessions
      const session1 = this.sessionManager.getSession(user1SessionId);
      const session2 = this.sessionManager.getSession(user2SessionId);

      if (session1 && session2) {
        session1.partnerId = user2SessionId;
        session1.currentRoom = match.roomId;
        session2.partnerId = user1SessionId;
        session2.currentRoom = match.roomId;
      }

      // Emit match events
      this.emitEvent(MATCHING_EVENTS.MATCH_FOUND, {
        matchId: match.id,
        roomId: match.roomId,
        user1: user1SessionId,
        user2: user2SessionId,
        timestamp: new Date(),
      });

      this.logger.info("Match created successfully", {
        matchId: match.id,
        roomId: match.roomId,
        user1: user1SessionId,
        user2: user2SessionId,
        activeMatches: this.stats.activeMatches,
      });

      // Set timeout for match acceptance (future feature)
      setTimeout(() => {
        this.checkMatchAcceptance(match.id);
      }, this.config.MATCH_TIMEOUT);
    } catch (error) {
      this.logger.error("Error processing successful match", {
        matchId: match.id,
        error,
      });
    }
  }

  /**
   * End a match
   */
  endMatch(matchId, reason = "normal", initiatorSessionId = null) {
    try {
      const match = this.activeMatches.get(matchId);
      if (!match) {
        return { success: false, reason: "match_not_found" };
      }

      // End the match
      match.end(reason);

      // Get session IDs
      const sessionIds = this.matchToSessions.get(matchId) || [];

      // Update sessions
      sessionIds.forEach((sessionId) => {
        const session = this.sessionManager.getSession(sessionId);
        if (session) {
          session.partnerId = null;
          session.currentRoom = null;
          this.sessionManager.updateSessionState(
            sessionId,
            USER_STATES.IDLE,
            `match_ended_${reason}`
          );
        }
      });

      // Clean up mappings
      this.activeMatches.delete(matchId);
      sessionIds.forEach((sessionId) => {
        this.sessionToMatch.delete(sessionId);
      });
      this.matchToSessions.delete(matchId);

      // Update statistics
      this.stats.activeMatches--;
      if (reason === "normal") {
        this.stats.successfulMatches++;
      } else {
        this.stats.abandonedMatches++;
      }

      // Update average match duration
      this.updateAverageMatchDuration(match.duration);

      this.logger.info("Match ended", {
        matchId,
        reason,
        duration: match.duration,
        initiator: initiatorSessionId,
      });

      return { success: true, duration: match.duration };
    } catch (error) {
      this.logger.error("Error ending match", { matchId, error });
      return { success: false, reason: "internal_error" };
    }
  }

  /**
   * Handle user requesting to find new partner (unmatch/rematch)
   */
  requestRematch(sessionId) {
    try {
      const matchId = this.sessionToMatch.get(sessionId);

      if (!matchId) {
        // User not in match, try to add to queue
        return this.addToQueue(sessionId);
      }

      const match = this.activeMatches.get(matchId);
      if (!match) {
        return { success: false, reason: "match_not_found" };
      }

      // End current match
      const endResult = this.endMatch(matchId, "rematch_requested", sessionId);

      if (!endResult.success) {
        return endResult;
      }

      // Add user back to queue
      const queueResult = this.addToQueue(sessionId);

      // Emit rematch event
      this.emitEvent(MATCHING_EVENTS.REMATCH_REQUESTED, {
        sessionId,
        previousMatch: matchId,
        timestamp: new Date(),
      });

      this.logger.info("Rematch requested", {
        sessionId,
        previousMatch: matchId,
        queueResult,
      });

      return queueResult;
    } catch (error) {
      this.logger.error("Error requesting rematch", { sessionId, error });
      return { success: false, reason: "internal_error" };
    }
  }

  // Helper methods

  updateQueuePositions() {
    this.waitingQueue.forEach((entry, index) => {
      entry.position = index + 1;
    });
    this.stats.currentQueueSize = this.waitingQueue.length;
  }

  applyPriorityBoosts() {
    const now = Date.now();
    this.waitingQueue.forEach((entry) => {
      if (entry.waitTime > this.config.PRIORITY_BOOST_TIME) {
        entry.priority = Math.min(entry.priority + 1, 5); // Max priority of 5
      }
    });
  }

  estimateWaitTime() {
    const avgWaitTime = this.stats.averageWaitTime;
    const queueSize = this.waitingQueue.length;

    if (queueSize <= 1) return 0;
    if (avgWaitTime === 0) return 30000; // Default 30 seconds

    return Math.min(avgWaitTime * (queueSize / 2), this.config.MAX_WAIT_TIME);
  }

  checkMatchAcceptance(matchId) {
    const match = this.activeMatches.get(matchId);
    if (!match || match.state !== MATCH_STATES.PENDING) {
      return;
    }

    // For V1, auto-accept matches (in future versions, users can decline)
    match.state = MATCH_STATES.ACTIVE;

    // Update session states to chatting
    const sessionIds = this.matchToSessions.get(matchId) || [];
    sessionIds.forEach((sessionId) => {
      this.sessionManager.updateSessionState(
        sessionId,
        USER_STATES.CHATTING_TEXT,
        "match_accepted"
      );
    });
  }

  startQueueProcessing() {
    this.queueProcessingInterval = setInterval(() => {
      this.processQueue();
    }, this.config.QUEUE_PROCESSING_INTERVAL);

    this.logger.info("Queue processing started", {
      interval: this.config.QUEUE_PROCESSING_INTERVAL,
    });
  }

  startQueueCleanup() {
    this.queueCleanupInterval = setInterval(() => {
      this.cleanupQueue();
    }, this.config.CLEANUP_INTERVAL);
  }

  cleanupQueue() {
    const now = Date.now();
    let cleanedCount = 0;

    this.waitingQueue = this.waitingQueue.filter((entry) => {
      const session = this.sessionManager.getSession(entry.sessionId);

      // Remove if session doesn't exist or is not in waiting state
      if (
        !session ||
        session.state !== USER_STATES.WAITING ||
        entry.waitTime > this.config.MAX_WAIT_TIME
      ) {
        cleanedCount++;
        return false;
      }

      return true;
    });

    if (cleanedCount > 0) {
      this.updateQueuePositions();
      this.logger.info("Queue cleanup completed", {
        cleanedEntries: cleanedCount,
        remainingQueue: this.waitingQueue.length,
      });
    }
  }

  updateAverageMatchDuration(newDuration) {
    const totalMatches = this.stats.totalMatches;
    if (totalMatches === 0) {
      this.stats.averageMatchDuration = newDuration;
    } else {
      this.stats.averageMatchDuration =
        (this.stats.averageMatchDuration * (totalMatches - 1) + newDuration) /
        totalMatches;
    }
  }

  emitEvent(eventName, data) {
    if (this.eventEmitter) {
      this.eventEmitter.emit(eventName, data);
    }
  }

  // Public API methods

  getQueueStatus() {
    return {
      queueSize: this.waitingQueue.length,
      estimatedWait: this.estimateWaitTime(),
      queue: this.waitingQueue.map((entry) => ({
        sessionId: entry.sessionId,
        position: entry.position,
        waitTime: entry.waitTime,
        priority: entry.priority,
      })),
    };
  }

  getMatchingStats() {
    return {
      ...this.stats,
      activeMatches: this.activeMatches.size,
      currentQueueSize: this.waitingQueue.length,
    };
  }

  getActiveMatch(sessionId) {
    const matchId = this.sessionToMatch.get(sessionId);
    return matchId ? this.activeMatches.get(matchId) : null;
  }

  shutdown() {
    this.logger.info("Shutting down MatchingManager");

    if (this.queueProcessingInterval) {
      clearInterval(this.queueProcessingInterval);
    }

    if (this.queueCleanupInterval) {
      clearInterval(this.queueCleanupInterval);
    }

    // End all active matches
    Array.from(this.activeMatches.keys()).forEach((matchId) => {
      this.endMatch(matchId, "server_shutdown");
    });

    this.logger.info("MatchingManager shutdown completed");
  }
}
