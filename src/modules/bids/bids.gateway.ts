import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { securityConfig } from '../../config/security.config';

@WebSocketGateway({
  cors: {
    // Use the same allowed origins as the HTTP CORS config (driven by ALLOWED_ORIGINS env var)
    origin: securityConfig.cors.allowedOrigins,
    credentials: true,
  },
})
export class BidsGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server: Server;

  handleConnection(_client: Socket) {}

  handleDisconnect(_client: Socket) {}

  @SubscribeMessage('join_lot')
  handleJoinLot(
    @MessageBody() body: { lotId: string },
    @ConnectedSocket() client: Socket,
  ) {
    if (!body?.lotId) {
      return { ok: false };
    }

    client.join(`lot:${body.lotId}`);
    return { ok: true, room: `lot:${body.lotId}` };
  }

  @SubscribeMessage('leave_lot')
  handleLeaveLot(
    @MessageBody() body: { lotId: string },
    @ConnectedSocket() client: Socket,
  ) {
    if (!body?.lotId) {
      return { ok: false };
    }

    client.leave(`lot:${body.lotId}`);
    return { ok: true, room: `lot:${body.lotId}` };
  }

  emitBidCreated(lotId: string, payload: any) {
    this.server.to(`lot:${lotId}`).emit('bid_created', payload);
  }

  emitLotUpdated(lotId: string, payload: any) {
    this.server.to(`lot:${lotId}`).emit('lot_updated', payload);
  }

  emitLotClosed(lotId: string, payload: any) {
    this.server.to(`lot:${lotId}`).emit('lot_closed', payload);
  }
}