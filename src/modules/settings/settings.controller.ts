import { Body, Controller, Get, Param, Post, Put, UseGuards } from "@nestjs/common";
import { SettingsService } from "./settings.service";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../security/guards/roles.guard";
import { Roles, UserRole } from "../security/decorators/roles.decorator";
import { Public } from "../security/decorators/public.decorator";

@Controller("settings")
export class SettingsController {

  constructor(private readonly service:SettingsService){}

  // Keys containing sensitive credentials — never exposed publicly (unauthenticated)
  private readonly SENSITIVE_KEYS = [
    'email.smtp_password',
    'email.alerts_smtp_password',
    'email.noreply_smtp_password',
    'email.smtp_user',
    'email.alerts_smtp_user',
    'email.noreply_smtp_user',
    'sms.twilio_auth_token',
    'sms.twilio_account_sid',
    'sms.http_params',
  ];

  @Public()
  @Get()
  async getAll(){
    const all = await this.service.getAll();
    return all.filter((s: any) => !this.SENSITIVE_KEYS.includes(s.key));
  }

  /** GET /settings/admin/all — retourne tous les paramètres y compris sensibles (admin seulement) */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Get('admin/all')
  async getAllForAdmin(){
    return this.service.getAll();
  }

  @Public()
  @Get(":key")
  async get(@Param("key") key:string){
    if (this.SENSITIVE_KEYS.includes(key)) {
      return null;
    }
    return this.service.get(key);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Put('bulk')
  async setBulk(@Body() body: { settings: { key: string; value: string }[] }) {
    await this.service.setMany(body.settings || []);
    return { ok: true };
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @Put(":key")
  async set(
    @Param("key") key:string,
    @Body() body:{value:string}
  ){
    return this.service.set(key,body.value);
  }

}