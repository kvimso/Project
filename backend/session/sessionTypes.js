// backend/session/sessionTypes.js

/**
 * Session Management Architecture
 *
 * This file defines all the data structures, constants, and types
 * used in the session management system.
 */

// User States in the chat system
export const USER_STATES = {
  CONNECTING: "connecting", // Initial connection state
  IDLE: "idle", // Connected but not doing anything
  WAITING: "waiting", // Looking for a chat partner
  MATCHED: "matched", // Found a partner, establishing connection
  CHATTING_TEXT: "chatting_text", // In text chat with someone
  CHATTING_VOICE: "chatting_voice", // In voice chat with someone
  CHATTING_VIDEO: "chatting_video", // In video chat with someone
  DISCONNECTING: "disconnecting", // Gracefully disconnecting
  DISCONNECTED: "disconnected", // Fully disconnected
};

// Session Events for internal tracking
export const SESSION_EVENTS = {
  CREATED: "session_created",
  UPDATED: "session_updated",
  DESTROYED: "session_destroyed",
  EXPIRED: "session_expired",
  STATE_CHANGED: "session_state_changed",
  HEARTBEAT: "session_heartbeat",
  CLEANUP: "session_cleanup",
};

// Timeout configurations (in milliseconds)
export const TIMEOUT_CONFIG = {
  SESSION_IDLE: 30 * 60 * 1000, // 30 minutes idle timeout
  CONNECTION: 60 * 1000, // 1 minute connection timeout
  HEARTBEAT_INTERVAL: 30 * 1000, // 30 seconds heartbeat
  HEARTBEAT_TIMEOUT: 90 * 1000, // 90 seconds without heartbeat = timeout
  CLEANUP_INTERVAL: 5 * 60 * 1000, // 5 minutes cleanup check
  WAITING_TIMEOUT: 10 * 60 * 1000, // 10 minutes waiting for match timeout
  RECONNECTION_WINDOW: 2 * 60 * 1000, // 2 minutes to reconnect with same session
};

// Session priorities for matching algorithm
export const SESSION_PRIORITIES = {
  NEW_USER: 1, // First time users
  RETURNING: 2, // Users who disconnected recently
  WAITING_LONG: 3, // Users waiting for a long time
  NORMAL: 4, // Regular priority
};

/**
 * Session Data Structure
 *
 * This is the core structure that holds all user session information
 */
export class SessionData {
  constructor(socketId, connectionInfo = {}) {
    // Core identifiers
    this.id = this.generateSessionId(); // Unique session ID
    this.socketId = socketId; // Current socket connection ID
    this.userId = this.generateUserId(); // Persistent user ID (for reconnections)

    // Timestamps
    this.createdAt = new Date();
    this.updatedAt = new Date();
    this.lastActivity = new Date();
    this.lastHeartbeat = new Date();
    this.connectionsHistory = []; // Track all connection attempts

    // Connection info
    this.connectionInfo = {
      ip: connectionInfo.ip || "unknown",
      userAgent: connectionInfo.userAgent || "unknown",
      origin: connectionInfo.origin || "unknown",
      transport: connectionInfo.transport || "unknown",
      ...connectionInfo,
    };

    // User state and preferences
    this.state = USER_STATES.CONNECTING;
    this.previousState = null;
    this.userInfo = {
      name: `Anonymous_${this.generateShortId()}`,
      isAnonymous: true,
      preferences: {
        ageRange: null,
        interests: [],
        language: "en",
        onlyText: false, // If true, don't offer voice/video
        region: null,
      },
    };

    // Chat and matching data
    this.currentRoom = null;
    this.partnerId = null; // Current chat partner's session ID
    this.chatHistory = []; // Session-specific chat history
    this.matchingAttempts = 0;
    this.matchingStartedAt = null;
    this.lastMatchAttemptAt = null;

    // Feature usage tracking
    this.features = {
      textMessages: 0,
      voiceCalls: 0,
      videoCalls: 0,
      connectionsCount: 1,
      totalChatTime: 0,
      averageSessionTime: 0,
    };

    // Session management
    this.isActive = true;
    this.timeoutId = null; // For session timeout
    this.heartbeatTimeoutId = null; // For heartbeat timeout
    this.priority = SESSION_PRIORITIES.NEW_USER;
    this.reconnectionToken = this.generateReconnectionToken();

    // Multiple tab/connection handling
    this.connections = new Map(); // Map of socketId -> connection data
    this.primaryConnection = socketId; // Primary connection for this session

    // Validation and security
    this.isValid = true;
    this.securityFlags = {
      suspiciousActivity: false,
      rateLimit: false,
      reportCount: 0,
    };
  }

  // Generate unique session ID (custom format for better debugging)
  generateSessionId() {
    const timestamp = Date.now().toString(36);
    const random = Math.random().toString(36).substring(2, 8);
    return `sess_${timestamp}_${random}`;
  }

  // Generate user ID (for reconnection purposes)
  generateUserId() {
    const timestamp = Date.now().toString(36);
    const random = Math.random().toString(36).substring(2, 10);
    return `user_${timestamp}_${random}`;
  }

  // Generate short ID for anonymous names
  generateShortId() {
    return Math.random().toString(36).substring(2, 6).toUpperCase();
  }

  // Generate reconnection token
  generateReconnectionToken() {
    return Math.random().toString(36).substring(2, 15);
  }

  // Update session activity
  updateActivity() {
    this.lastActivity = new Date();
    this.updatedAt = new Date();
  }

  // Update heartbeat
  updateHeartbeat() {
    this.lastHeartbeat = new Date();
    this.updateActivity();
  }

  // Change user state with validation
  setState(newState, reason = "") {
    if (!Object.values(USER_STATES).includes(newState)) {
      throw new Error(`Invalid state: ${newState}`);
    }

    this.previousState = this.state;
    this.state = newState;
    this.updateActivity();

    // Log state change
    console.log(
      `[SESSION] ${this.id} state changed: ${this.previousState} → ${newState} (${reason})`
    );
  }

  // Add connection to this session
  addConnection(socketId, connectionInfo = {}) {
    this.connections.set(socketId, {
      socketId,
      connectedAt: new Date(),
      connectionInfo,
      isPrimary: this.connections.size === 0,
    });

    // Update primary connection if this is the first or if primary is disconnected
    if (!this.connections.has(this.primaryConnection)) {
      this.primaryConnection = socketId;
    }

    this.connectionsHistory.push({
      socketId,
      connectedAt: new Date(),
      connectionInfo,
    });

    this.features.connectionsCount++;
    this.updateActivity();
  }

  // Remove connection from session
  removeConnection(socketId) {
    const connectionData = this.connections.get(socketId);
    if (!connectionData) return false;

    // Calculate connection time
    const connectionTime = Date.now() - connectionData.connectedAt.getTime();
    this.features.totalChatTime += connectionTime;

    this.connections.delete(socketId);

    // Update primary connection if needed
    if (this.primaryConnection === socketId && this.connections.size > 0) {
      this.primaryConnection = this.connections.keys().next().value;
    }

    return this.connections.size === 0; // Return true if no connections left
  }

  // Check if session has expired
  isExpired() {
    const now = Date.now();
    const idleTime = now - this.lastActivity.getTime();
    const heartbeatTime = now - this.lastHeartbeat.getTime();

    return (
      idleTime > TIMEOUT_CONFIG.SESSION_IDLE ||
      heartbeatTime > TIMEOUT_CONFIG.HEARTBEAT_TIMEOUT
    );
  }

  // Check if session should be cleaned up
  shouldCleanup() {
    return (
      !this.isActive ||
      this.connections.size === 0 ||
      this.isExpired() ||
      !this.isValid
    );
  }

  // Get session statistics
  getStats() {
    const now = Date.now();
    const sessionDuration = now - this.createdAt.getTime();
    const timeSinceActivity = now - this.lastActivity.getTime();

    return {
      sessionId: this.id,
      userId: this.userId,
      duration: sessionDuration,
      timeSinceActivity,
      state: this.state,
      connectionCount: this.features.connectionsCount,
      messageCount: this.features.textMessages,
      totalChatTime: this.features.totalChatTime,
      averageSessionTime:
        this.features.totalChatTime / this.features.connectionsCount,
      isExpired: this.isExpired(),
      activeConnections: this.connections.size,
    };
  }

  // Serialize session for storage or transmission
  toJSON() {
    return {
      id: this.id,
      socketId: this.socketId,
      userId: this.userId,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
      lastActivity: this.lastActivity,
      state: this.state,
      userInfo: this.userInfo,
      currentRoom: this.currentRoom,
      partnerId: this.partnerId,
      features: this.features,
      connectionCount: this.connections.size,
      isActive: this.isActive,
      stats: this.getStats(),
    };
  }

  // Create session from stored data (for persistence)
  static fromJSON(data) {
    const session = new SessionData(data.socketId);

    // Restore core data
    session.id = data.id;
    session.userId = data.userId;
    session.createdAt = new Date(data.createdAt);
    session.updatedAt = new Date(data.updatedAt);
    session.lastActivity = new Date(data.lastActivity);
    session.state = data.state;
    session.userInfo = data.userInfo;
    session.currentRoom = data.currentRoom;
    session.partnerId = data.partnerId;
    session.features = data.features;
    session.isActive = data.isActive;

    return session;
  }
}
