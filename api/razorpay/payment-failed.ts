import { processRecordFailedRazorpayPayment } from '../../server/razorpayHandler.js';

interface ServerlessReq {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
  body?: unknown;
}

interface ServerlessRes {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => { json: (body: unknown) => void };
}

export default async function handler(req: ServerlessReq, res: ServerlessRes) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  try {
    let parsedBody: unknown = req.body;
    if (Buffer.isBuffer(req.body)) {
      parsedBody = JSON.parse(req.body.toString('utf8'));
    } else if (typeof req.body === 'string') {
      parsedBody = req.body.trim() ? JSON.parse(req.body) : {};
    }

    const forwarded = req.headers?.['x-forwarded-for'];
    const forwardedIp = Array.isArray(forwarded)
      ? forwarded[0]
      : typeof forwarded === 'string'
      ? forwarded.split(',')[0].trim()
      : '';
    const clientIp = forwardedIp || req.socket?.remoteAddress || 'unknown';

    const result = await processRecordFailedRazorpayPayment(parsedBody, clientIp);
    return res.status(result.statusCode).json(result.body);
  } catch (err: unknown) {
    if (err instanceof SyntaxError) {
      return res.status(400).json({ error: 'Invalid JSON request payload.' });
    }
    console.error('Unhandled error in /api/razorpay/payment-failed:', err);
    return res.status(500).json({
      error: err instanceof Error ? err.message : 'Unable to record failed payment.',
    });
  }
}
