import { processStep1CustomerDetails } from '../../server/step1PurchaseHandler.js';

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

  let parsedBody: unknown = req.body;
  if (typeof req.body === 'string') {
    try {
      parsedBody = JSON.parse(req.body);
    } catch {
      return res.status(400).json({ error: 'Invalid JSON request payload.' });
    }
  }

  const forwarded = req.headers?.['x-forwarded-for'];
  const forwardedIp = Array.isArray(forwarded)
    ? forwarded[0]
    : typeof forwarded === 'string'
    ? forwarded.split(',')[0].trim()
    : '';
  const clientIp = forwardedIp || req.socket?.remoteAddress || 'unknown';

  const result = await processStep1CustomerDetails(parsedBody, clientIp);
  return res.status(result.statusCode).json(result.body);
}
