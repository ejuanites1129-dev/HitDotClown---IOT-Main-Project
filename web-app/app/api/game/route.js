import 'server-only';
import { env } from 'cloudflare:workers';
import { handleGameRequest } from '../../../src/server/gameApi.js';

export const dynamic = 'force-dynamic';
export const GET = (request) => handleGameRequest(request, env);
export const POST = (request) => handleGameRequest(request, env);
