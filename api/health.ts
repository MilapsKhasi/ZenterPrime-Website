import { isStep1StorageConfigured } from '../server/step1PurchaseHandler.js';
import {
  isRazorpayConfigured,
  isServerLaunched,
  LAUNCH_TIMESTAMP_MS,
} from '../server/razorpayHandler.js';

interface ServerlessReq {
  method?: string;
}

interface ServerlessRes {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => { json: (body: unknown) => void };
}

export default async function handler(req: ServerlessReq, res: ServerlessRes) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  try {
    const serverTimeMs = Date.now();
    return res.status(200).json({
      ok: true,
      step1StorageConfigured: isStep1StorageConfigured(),
      razorpayConfigured: isRazorpayConfigured(),
      serverTimeMs,
      launchTimestampMs: LAUNCH_TIMESTAMP_MS,
      isReleased: isServerLaunched(serverTimeMs),
    });
  } catch (err: unknown) {
    return res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Health check failed.',
    });
  }
}
