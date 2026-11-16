/**
 * OptionalJwtAuthGuard
 *
 * Variante NON bloquante de JwtAuthGuard : si un Bearer token valide est présent,
 * `request.user` est peuplé ; sinon la requête passe en ANONYME (jamais rejetée).
 *
 * Usage : sur une route `@Public()` qui doit rester accessible à tous MAIS veut
 * connaître le rôle de l'appelant s'il est authentifié (ex. décider de la
 * sérialisation publique vs privée d'un lot — masquage du prix de réserve).
 *
 *   @Public()
 *   @UseGuards(OptionalJwtAuthGuard)
 *   @Get('active') findActive(@Req() req) { ... req.user peut être défini ou non ... }
 */
import { ExecutionContext, Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

@Injectable()
export class OptionalJwtAuthGuard extends AuthGuard('jwt') {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    try {
      // Exécute la stratégie 'jwt' : peuple request.user si le token est valide.
      await super.canActivate(context);
    } catch {
      // Aucun token / token invalide → on reste anonyme, on ne bloque JAMAIS.
    }
    return true;
  }

  // Ne jamais lever d'exception : renvoyer l'utilisateur si présent, sinon null.
  handleRequest(_err: any, user: any): any {
    return user || null;
  }
}
