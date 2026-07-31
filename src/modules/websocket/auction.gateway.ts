import { WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server } from 'socket.io';

@WebSocketGateway({ cors: { origin: '*' } })
export class AuctionGateway {
  @WebSocketServer()
  server: Server;

  notifyBid(lotId: string, price: number) {
    this.server.emit('bid_update', { lotId, price });
  }
}
