'use server';

import { headers } from 'next/headers';
import { PasswordResetService, type RedeemResult } from '@/services/PasswordResetService';
import { AuthGuardService } from '@/services/AuthGuardService';

/** Spends a new password link. Wrong links count against the caller's address. */
export async function redeemPasswordLink(token: string, password: string, confirmation: string): Promise<RedeemResult> {
    const ip = AuthGuardService.clientIp(await headers());
    return PasswordResetService.redeem(typeof token === 'string' ? token : '', password, confirmation, ip);
}
