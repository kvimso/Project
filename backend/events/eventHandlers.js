// backend/events/eventHandlers.js
import {
  CONNECTION_EVENTS,
  ROOM_EVENTS,
  MESSAGE_EVENTS,
  USER_EVENTS,
  ERROR_EVENTS,
} from "./eventConstants.js";
import { USER_STATES } from "../session/sessionTypes.js";
import { SessionHelpers } from "../session/sessionMiddleware.js";

// Error response helper
function createErrorResponse(code, message, details = {}) {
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

// Success response helper
function createSuccessResponse(data = {}, message = "Success") {
  return {
    success: true,
    data,
    message,
    timestamp: new Date(),
  };
}

// Validation helpers
function validateRoomData(data) {
  const errors = [];

  if (!data.roomId || typeof data.roomId !== "string") {
    errors.push("Room ID is required and must be a string");
  }

  if (data.roomId && data.roomId.length > 50) {
    errors.push("Room ID must be less than 50 characters");
  }

  return errors;
}

function validateMessageData(data) {
  const errors = [];

  if (!data.message || typeof data.message !== "string") {
    errors.push("Message is required and must be a string");
  }

  if (data.message && data.message.length > 1000) {
    errors.push("Message must be less than 1000 characters");
  }

  if (data.message && data.message.trim().length === 0) {
    errors.push("Message cannot be empty");
  }

  return errors;
}

/**
 * Updated EventHandlers class with session integration
 */
export class EventHandlers {
  constructor(io, sessionManager, logger) {
    this.io = io;
    this.sessionManager = sessionManager;
    this.log = logger;

    // Room data structure (this could be moved to a separate RoomManager in the future)
    this.activeRooms = new Map(); // roomId -> room data
    this.sessionToRoom = new Map(); // sessionId -> roomId
  }

  /**
   * Handle room joining with session integration
   */
  handleJoinRoom(socket, data, acknowledgment) {
    try {
      const session = SessionHelpers.getSessionFromSocket(socket);
      if (!session) {
        const errorResponse = createErrorResponse(
          "NO_SESSION",
          "No active session"
        );
        if (acknowledgment) acknowledgment(errorResponse);
        return;
      }

      // Validate input
      const validationErrors = validateRoomData(data);
      if (validationErrors.length > 0) {
        const errorResponse = createErrorResponse(
          "VALIDATION_ERROR",
          "Invalid room data",
          { errors: validationErrors }
        );

        socket.emit(ERROR_EVENTS.VALIDATION_ERROR, errorResponse);
        if (acknowledgment) acknowledgment(errorResponse);
        return;
      }

      const { roomId, userInfo } = data;

      // Update user info in session
      if (userInfo) {
        SessionHelpers.updateSessionUserInfo(socket, userInfo);
      }

      this.log.info("User attempting to join room", {
        sessionId: session.id,
        socketId: socket.id,
        roomId,
        userInfo: session.userInfo,
      });

      // Leave current room if in one
      const currentRoomId = this.sessionToRoom.get(session.id);
      if (currentRoomId) {
        this.leaveRoom(session, currentRoomId);
      }

      // Join new room
      this.joinRoom(session, roomId, socket);

      // Update session state
      this.sessionManager.updateSessionState(
        session.id,
        USER_STATES.CHATTING_TEXT,
        `joined room ${roomId}`
      );

      const room = this.activeRooms.get(roomId);
      const responseData = {
        roomId: roomId,
        userCount: room.sessions.length,
        roomInfo: {
          createdAt: room.createdAt,
          messageCount: room.messageCount,
        },
        sessionInfo: {
          sessionId: session.id,
          userId: session.userId,
          state: session.state,
        },
      };

      // Send acknowledgment
      const successResponse = createSuccessResponse(
        responseData,
        `Successfully joined room ${roomId}`
      );

      if (acknowledgment) acknowledgment(successResponse);

      // Send room joined event
      socket.emit(ROOM_EVENTS.ROOM_JOINED, responseData);

      // Notify others in room
      socket.to(roomId).emit(ROOM_EVENTS.USER_JOINED_ROOM, {
        userInfo: session.userInfo,
        userCount: room.sessions.length,
        timestamp: new Date(),
      });

      this.log.info("User joined room successfully", {
        sessionId: session.id,
        socketId: socket.id,
        roomId,
        userCount: room.sessions.length,
      });
    } catch (error) {
      this.log.error("Error in handleJoinRoom", { socketId: socket.id, error });

      const errorResponse = createErrorResponse(
        "SERVER_ERROR",
        "An unexpected error occurred while joining the room",
        { error: error.message }
      );

      socket.emit(ERROR_EVENTS.SERVER_ERROR, errorResponse);
      if (acknowledgment) acknowledgment(errorResponse);
    }
  }

  /**
   * Handle message sending with session integration
   */
  handleSendMessage(socket, data, acknowledgment) {
    try {
      const session = SessionHelpers.getSessionFromSocket(socket);
      if (!session) {
        const errorResponse = createErrorResponse(
          "NO_SESSION",
          "No active session"
        );
        if (acknowledgment) acknowledgment(errorResponse);
        return;
      }

      // Validate message data
      const validationErrors = validateMessageData(data);
      if (validationErrors.length > 0) {
        const errorResponse = createErrorResponse(
          "VALIDATION_ERROR",
          "Invalid message data",
          { errors: validationErrors }
        );

        socket.emit(ERROR_EVENTS.VALIDATION_ERROR, errorResponse);
        if (acknowledgment) acknowledgment(errorResponse);
        return;
      }

      const { roomId, message, timestamp } = data;
      const currentRoomId = this.sessionToRoom.get(session.id);

      // Check if user is in the specified room
      if (!currentRoomId || currentRoomId !== roomId) {
        const errorResponse = createErrorResponse(
          "AUTHORIZATION_ERROR",
          "You are not currently in this room",
          { currentRoom: currentRoomId, requestedRoom: roomId }
        );

        socket.emit(ERROR_EVENTS.AUTHORIZATION_ERROR, errorResponse);
        if (acknowledgment) acknowledgment(errorResponse);
        return;
      }

      // Mark message activity in session
      SessionHelpers.markSessionActivity(socket, "message");

      // Update room message count
      if (this.activeRooms.has(roomId)) {
        const room = this.activeRooms.get(roomId);
        room.messageCount++;
        room.lastActivity = new Date();
        this.activeRooms.set(roomId, room);
      }

      // Create message object
      const messageData = {
        id: `msg_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        message: message.trim(),
        timestamp: timestamp || new Date(),
        sender: session.userInfo,
        roomId: roomId,
        sessionId: session.id,
        messageNumber: session.features.textMessages,
      };

      // Store message in session chat history
      session.chatHistory.push(messageData);

      // Send acknowledgment first
      const successResponse = createSuccessResponse(
        { messageId: messageData.id },
        "Message sent successfully"
      );

      if (acknowledgment) acknowledgment(successResponse);

      // Broadcast message to room
      this.io.to(roomId).emit(MESSAGE_EVENTS.RECEIVE_MESSAGE, messageData);

      this.log.info("Message sent", {
        sessionId: session.id,
        roomId,
        messageId: messageData.id,
        messageLength: message.length,
        sender: session.userInfo?.name,
      });
    } catch (error) {
      this.log.error("Error in handleSendMessage", {
        socketId: socket.id,
        error,
      });

      const errorResponse = createErrorResponse(
        "SERVER_ERROR",
        "Failed to send message",
        { error: error.message }
      );

      socket.emit(ERROR_EVENTS.SERVER_ERROR, errorResponse);
      if (acknowledgment) acknowledgment(errorResponse);
    }
  }

  /**
   * Handle typing indicators with session integration
   */
  handleTypingStart(socket, data) {
    const session = SessionHelpers.getSessionFromSocket(socket);
    if (!session) return;

    const { roomId } = data;
    const currentRoomId = this.sessionToRoom.get(session.id);

    if (currentRoomId && currentRoomId === roomId) {
      socket.to(roomId).emit(USER_EVENTS.USER_TYPING, {
        user: session.userInfo,
        sessionId: session.id,
        isTyping: true,
        timestamp: new Date(),
      });
    }
  }

  handleTypingStop(socket, data) {
    const session = SessionHelpers.getSessionFromSocket(socket);
    if (!session) return;

    const { roomId } = data;
    const currentRoomId = this.sessionToRoom.get(session.id);

    if (currentRoomId && currentRoomId === roomId) {
      socket.to(roomId).emit(USER_EVENTS.USER_TYPING, {
        user: session.userInfo,
        sessionId: session.id,
        isTyping: false,
        timestamp: new Date(),
      });
    }
  }

  /**
   * Handle getting room information
   */
  handleGetRoomInfo(socket, data, acknowledgment) {
    try {
      const session = SessionHelpers.getSessionFromSocket(socket);
      if (!session) {
        const errorResponse = createErrorResponse(
          "NO_SESSION",
          "No active session"
        );
        if (acknowledgment) acknowledgment(errorResponse);
        return;
      }

      const { roomId } = data;

      if (!roomId) {
        const errorResponse = createErrorResponse(
          "VALIDATION_ERROR",
          "Room ID is required"
        );
        if (acknowledgment) acknowledgment(errorResponse);
        return;
      }

      const room = this.activeRooms.get(roomId);

      if (!room) {
        const errorResponse = createErrorResponse(
          "NOT_FOUND",
          "Room not found",
          { roomId }
        );
        if (acknowledgment) acknowledgment(errorResponse);
        return;
      }

      const roomInfo = {
        id: room.id,
        userCount: room.sessions.length,
        messageCount: room.messageCount,
        createdAt: room.createdAt,
        lastActivity: room.lastActivity,
        sessions: room.sessions
          .map((sessionId) => {
            const roomSession = this.sessionManager.getSession(sessionId);
            return roomSession
              ? {
                  sessionId: roomSession.id,
                  name: roomSession.userInfo.name,
                  joinedAt: room.joinedTimes.get(sessionId) || room.createdAt,
                  state: roomSession.state,
                }
              : null;
          })
          .filter(Boolean),
      };

      const successResponse = createSuccessResponse(
        roomInfo,
        "Room info retrieved"
      );
      if (acknowledgment) acknowledgment(successResponse);
    } catch (error) {
      this.log.error("Error in handleGetRoomInfo", {
        socketId: socket.id,
        error,
      });

      const errorResponse = createErrorResponse(
        "SERVER_ERROR",
        "Failed to get room info",
        { error: error.message }
      );
      if (acknowledgment) acknowledgment(errorResponse);
    }
  }

  /**
   * Handle leaving room
   */
  handleLeaveRoom(socket, data, acknowledgment) {
    try {
      const session = SessionHelpers.getSessionFromSocket(socket);
      if (!session) {
        const errorResponse = createErrorResponse(
          "NO_SESSION",
          "No active session"
        );
        if (acknowledgment) acknowledgment(errorResponse);
        return;
      }

      const currentRoomId = this.sessionToRoom.get(session.id);

      if (currentRoomId) {
        this.leaveRoom(session, currentRoomId);

        // Update session state
        this.sessionManager.updateSessionState(
          session.id,
          USER_STATES.IDLE,
          "left room manually"
        );
      }

      const successResponse = createSuccessResponse(
        {},
        "Successfully left room"
      );
      if (acknowledgment) acknowledgment(successResponse);
    } catch (error) {
      this.log.error("Error in handleLeaveRoom", {
        socketId: socket.id,
        error,
      });

      const errorResponse = createErrorResponse(
        "SERVER_ERROR",
        "Error while leaving room",
        { error: error.message }
      );
      if (acknowledgment) acknowledgment(errorResponse);
    }
  }

  // Helper methods for room management

  /**
   * Join a room
   */
  joinRoom(session, roomId, socket) {
    // Create room if it doesn't exist
    if (!this.activeRooms.has(roomId)) {
      this.activeRooms.set(roomId, {
        id: roomId,
        sessions: [],
        joinedTimes: new Map(),
        createdAt: new Date(),
        messageCount: 0,
        lastActivity: new Date(),
      });
    }

    const room = this.activeRooms.get(roomId);

    // Add session to room
    if (!room.sessions.includes(session.id)) {
      room.sessions.push(session.id);
      room.joinedTimes.set(session.id, new Date());
    }

    // Join socket to room
    socket.join(roomId);

    // Update mappings
    this.sessionToRoom.set(session.id, roomId);
    session.currentRoom = roomId;

    this.activeRooms.set(roomId, room);
  }

  /**
   * Leave a room
   */
  leaveRoom(session, roomId) {
    const room = this.activeRooms.get(roomId);
    if (!room) return;

    // Remove session from room
    room.sessions = room.sessions.filter(
      (sessionId) => sessionId !== session.id
    );
    room.joinedTimes.delete(session.id);

    // Update mappings
    this.sessionToRoom.delete(session.id);
    session.currentRoom = null;

    // Get socket and leave room
    const socket = this.getSocketBySessionId(session.id);
    if (socket) {
      socket.leave(roomId);

      // Notify others in room
      socket.to(roomId).emit(ROOM_EVENTS.USER_LEFT_ROOM, {
        userInfo: session.userInfo,
        sessionId: session.id,
        userCount: room.sessions.length,
        timestamp: new Date(),
      });
    }

    // Clean up empty rooms
    if (room.sessions.length === 0) {
      this.activeRooms.delete(roomId);
      this.log.info("Room cleaned up", { roomId });
    } else {
      this.activeRooms.set(roomId, room);
    }

    this.log.info("Session left room", {
      sessionId: session.id,
      roomId,
      remainingUsers: room.sessions.length,
    });
  }

  /**
   * Get socket by session ID
   */
  getSocketBySessionId(sessionId) {
    const session = this.sessionManager.getSession(sessionId);
    if (!session) return null;

    // Get primary connection socket
    const primarySocketId = session.primaryConnection;
    return this.io.sockets.sockets.get(primarySocketId);
  }

  /**
   * Handle session cleanup (called when session is destroyed)
   */
  handleSessionCleanup(sessionId) {
    const roomId = this.sessionToRoom.get(sessionId);

    if (roomId) {
      const session = this.sessionManager.getSession(sessionId);
      if (session) {
        this.leaveRoom(session, roomId);
      } else {
        // Session already destroyed, clean up manually
        const room = this.activeRooms.get(roomId);
        if (room) {
          room.sessions = room.sessions.filter((id) => id !== sessionId);
          room.joinedTimes.delete(sessionId);

          if (room.sessions.length === 0) {
            this.activeRooms.delete(roomId);
          } else {
            this.activeRooms.set(roomId, room);
          }
        }

        this.sessionToRoom.delete(sessionId);
      }
    }
  }

  /**
   * Get room statistics
   */
  getRoomStatistics() {
    const rooms = Array.from(this.activeRooms.entries()).map(
      ([roomId, room]) => ({
        roomId,
        userCount: room.sessions.length,
        messageCount: room.messageCount,
        createdAt: room.createdAt,
        lastActivity: room.lastActivity,
      })
    );

    return {
      totalRooms: this.activeRooms.size,
      totalUsersInRooms: rooms.reduce((sum, room) => sum + room.userCount, 0),
      averageUsersPerRoom:
        rooms.length > 0
          ? rooms.reduce((sum, room) => sum + room.userCount, 0) / rooms.length
          : 0,
      rooms: rooms.sort((a, b) => b.userCount - a.userCount),
    };
  }
}
