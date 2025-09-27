// backend/events/eventConstants.js

/**
 * Socket.io Event Constants & Naming Conventions
 *
 * Naming Convention Rules:
 * - Use SCREAMING_SNAKE_CASE for constants
 * - Use kebab-case for actual event names
 * - Prefix with action type: CONNECTION_, ROOM_, MESSAGE_, USER_, ERROR_, etc.
 * - Use verb-noun pattern: "join-room", "send-message", "user-typing"
 * - Server->Client events often end with past tense: "message-sent", "room-joined"
 * - Client->Server events use present tense: "send-message", "join-room"
 */

// Connection Events
export const CONNECTION_EVENTS = {
  // Socket.io built-in events
  CONNECT: "connect",
  DISCONNECT: "disconnect",
  CONNECT_ERROR: "connect_error",

  // Custom connection events
  CLIENT_CONNECTED: "client-connected",
  CONNECTION_CONFIRMED: "connection-confirmed",
  HEARTBEAT: "heartbeat",
  PING: "ping",
  PONG: "pong",
};

// Room Management Events
export const ROOM_EVENTS = {
  // Client -> Server
  JOIN_ROOM: "join-room",
  LEAVE_ROOM: "leave-room",
  CREATE_ROOM: "create-room",
  GET_ROOM_INFO: "get-room-info",

  // Server -> Client
  ROOM_JOINED: "room-joined",
  ROOM_LEFT: "room-left",
  ROOM_CREATED: "room-created",
  ROOM_INFO: "room-info",
  ROOM_FULL: "room-full",
  ROOM_NOT_FOUND: "room-not-found",

  // Room state changes
  USER_JOINED_ROOM: "user-joined-room",
  USER_LEFT_ROOM: "user-left-room",
  ROOM_COUNT_UPDATED: "room-count-updated",
};

// Message Events
export const MESSAGE_EVENTS = {
  // Client -> Server
  SEND_MESSAGE: "send-message",
  EDIT_MESSAGE: "edit-message",
  DELETE_MESSAGE: "delete-message",

  // Server -> Client
  RECEIVE_MESSAGE: "receive-message",
  MESSAGE_SENT: "message-sent",
  MESSAGE_EDITED: "message-edited",
  MESSAGE_DELETED: "message-deleted",
  MESSAGE_FAILED: "message-failed",

  // Message status
  MESSAGE_DELIVERED: "message-delivered",
  MESSAGE_READ: "message-read",
};

// User Interaction Events
export const USER_EVENTS = {
  // Typing indicators
  TYPING_START: "typing-start",
  TYPING_STOP: "typing-stop",
  USER_TYPING: "user-typing",

  // User presence
  USER_ONLINE: "user-online",
  USER_OFFLINE: "user-offline",
  USER_STATUS_CHANGED: "user-status-changed",

  // User actions
  USER_JOIN: "user-join",
  USER_LEAVE: "user-leave",
  USER_UPDATE_PROFILE: "user-update-profile",

  // Progressive features (voice/video)
  REQUEST_VOICE_CHAT: "request-voice-chat",
  REQUEST_VIDEO_CHAT: "request-video-chat",
  ACCEPT_VOICE_CHAT: "accept-voice-chat",
  ACCEPT_VIDEO_CHAT: "accept-video-chat",
  DECLINE_VOICE_CHAT: "decline-voice-chat",
  DECLINE_VIDEO_CHAT: "decline-video-chat",
};

// Error Events
export const ERROR_EVENTS = {
  // General errors
  ERROR: "error",
  VALIDATION_ERROR: "validation-error",
  AUTHENTICATION_ERROR: "auth-error",
  AUTHORIZATION_ERROR: "authorization-error",

  // Specific errors
  ROOM_ERROR: "room-error",
  MESSAGE_ERROR: "message-error",
  CONNECTION_ERROR: "connection-error",
  RATE_LIMIT_ERROR: "rate-limit-error",
  SERVER_ERROR: "server-error",
};

// System Events
export const SYSTEM_EVENTS = {
  // Server status
  SERVER_MAINTENANCE: "server-maintenance",
  SERVER_RESTART: "server-restart",

  // Notifications
  NOTIFICATION: "notification",
  ANNOUNCEMENT: "announcement",

  // Debugging
  DEBUG_INFO: "debug-info",
  LOG_EVENT: "log-event",
};

// Matching/Pairing Events (for random user matching)
export const MATCHING_EVENTS = {
  // Client -> Server
  START_MATCHING: "start-matching",
  STOP_MATCHING: "stop-matching",
  NEXT_PARTNER: "next-partner",

  // Server -> Client
  MATCH_FOUND: "match-found",
  MATCH_FAILED: "match-failed",
  PARTNER_DISCONNECTED: "partner-disconnected",
  MATCHING_STARTED: "matching-started",
  MATCHING_STOPPED: "matching-stopped",
};

// Export all events as a single object for easy access
export const ALL_EVENTS = {
  ...CONNECTION_EVENTS,
  ...ROOM_EVENTS,
  ...MESSAGE_EVENTS,
  ...USER_EVENTS,
  ...ERROR_EVENTS,
  ...SYSTEM_EVENTS,
  ...MATCHING_EVENTS,
};

// Event Categories for organizing handlers
export const EVENT_CATEGORIES = {
  CONNECTION: "connection",
  ROOM: "room",
  MESSAGE: "message",
  USER: "user",
  ERROR: "error",
  SYSTEM: "system",
  MATCHING: "matching",
};

// Event Priorities (for handling order)
export const EVENT_PRIORITIES = {
  CRITICAL: 1, // Connection, errors
  HIGH: 2, // Messages, user actions
  MEDIUM: 3, // Room management
  LOW: 4, // Typing indicators, presence
};

// Acknowledgment timeout settings
export const ACK_SETTINGS = {
  TIMEOUT: 5000, // 5 seconds default
  RETRY_COUNT: 3, // Number of retries
  RETRY_DELAY: 1000, // 1 second between retries
};
