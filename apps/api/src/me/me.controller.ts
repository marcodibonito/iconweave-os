import { Controller, Get, Inject, UseGuards } from '@nestjs/common';
import { AuthService, type OwnerContext, type OwnerProfile } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';

/** Indirizzo riservato di dimostrazione: chi è entrato. */
@Controller('me')
@UseGuards(OwnerSessionGuard)
export class MeController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  @Get()
  get(@CurrentOwner() owner: OwnerContext): Promise<OwnerProfile> {
    return this.auth.profile(owner);
  }
}
