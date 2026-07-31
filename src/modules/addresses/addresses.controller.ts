import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AddressesService } from './addresses.service';

@Controller()
@UseGuards(JwtAuthGuard)
export class AddressesController {
  constructor(private readonly service: AddressesService) {}

  private getUserId(req: any): string {
    return req.user?.sub || req.user?.id;
  }

  // GET /addresses/me
  @Get('addresses/me')
  async list(@Req() req: any) {
    return this.service.findByUser(this.getUserId(req));
  }

  // GET /users/me/addresses  (alternative path)
  @Get('users/me/addresses')
  async listAlt(@Req() req: any) {
    return this.service.findByUser(this.getUserId(req));
  }

  // POST /addresses
  @Post('addresses')
  async create(@Req() req: any, @Body() body: any) {
    return this.service.create(this.getUserId(req), body);
  }

  // POST /users/me/addresses  (alternative path)
  @Post('users/me/addresses')
  async createAlt(@Req() req: any, @Body() body: any) {
    return this.service.create(this.getUserId(req), body);
  }

  // PUT /addresses/:id
  @Put('addresses/:id')
  async update(@Req() req: any, @Param('id') id: string, @Body() body: any) {
    return this.service.update(this.getUserId(req), id, body);
  }

  // PUT /users/me/addresses/:id  (alternative path)
  @Put('users/me/addresses/:id')
  async updateAlt(@Req() req: any, @Param('id') id: string, @Body() body: any) {
    return this.service.update(this.getUserId(req), id, body);
  }

  // DELETE /addresses/:id
  @Delete('addresses/:id')
  async remove(@Req() req: any, @Param('id') id: string) {
    return this.service.remove(this.getUserId(req), id);
  }

  // DELETE /users/me/addresses/:id  (alternative path)
  @Delete('users/me/addresses/:id')
  async removeAlt(@Req() req: any, @Param('id') id: string) {
    return this.service.remove(this.getUserId(req), id);
  }

  // POST /addresses/:id/default
  @Post('addresses/:id/default')
  async setDefault(@Req() req: any, @Param('id') id: string) {
    return this.service.setDefault(this.getUserId(req), id);
  }

  // POST /users/me/addresses/:id/default  (alternative path)
  @Post('users/me/addresses/:id/default')
  async setDefaultAlt(@Req() req: any, @Param('id') id: string) {
    return this.service.setDefault(this.getUserId(req), id);
  }
}
