import 'dotenv/config';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import {
  isStep1StorageConfigured,
  processStep1CustomerDetails,
} from './server/step1PurchaseHandler.ts';
import {
  isRazorpayConfigured,
  isServerLaunched,
  LAUNCH_TIMESTAMP_MS,
  processCreateRazorpayOrder,
  processRecordFailedRazorpayPayment,
  processVerifyRazorpayPayment,
} from './server/razorpayHandler.ts';
import {
  processAccountLogin,
  processVerifyLicenseKey,
} from './server/accountHandler.ts';

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    const serverTimeMs = Date.now();
    return res.json({
      ok: true,
      step1StorageConfigured: isStep1StorageConfigured(),
      razorpayConfigured: isRazorpayConfigured(),
      serverTimeMs,
      launchTimestampMs: LAUNCH_TIMESTAMP_MS,
      isReleased: isServerLaunched(serverTimeMs),
    });
  });

  // Step 1 Customer Details Backend Storage -> public.license_reservation
  app.post('/api/license-purchases/step1', async (req: Request, res: Response) => {
    const result = await processStep1CustomerDetails(req.body, req.ip || 'unknown');
    return res.status(result.statusCode).json(result.body);
  });

  // Razorpay Order Creation (Part A)
  const handleCreateOrder = async (req: Request, res: Response) => {
    const result = await processCreateRazorpayOrder(req.body, req.ip || 'unknown');
    return res.status(result.statusCode).json(result.body);
  };
  app.post('/api/create-order', handleCreateOrder);
  app.post('/api/razorpay/create-order', handleCreateOrder);

  // Razorpay Signature Verification & Atomic License Issuance (Part B)
  const handleVerifyPayment = async (req: Request, res: Response) => {
    const result = await processVerifyRazorpayPayment(req.body, req.ip || 'unknown');
    return res.status(result.statusCode).json(result.body);
  };
  app.post('/api/verify-payment', handleVerifyPayment);
  app.post('/api/razorpay/verify', handleVerifyPayment);

  // Razorpay Failed Payment Logger (Part C)
  app.post('/api/razorpay/payment-failed', async (req: Request, res: Response) => {
    const result = await processRecordFailedRazorpayPayment(req.body, req.ip || 'unknown');
    return res.status(result.statusCode).json(result.body);
  });

  // Account Login (Paid Licenses + Reserved Accounts awaiting payment completion)
  app.post('/api/account/login', async (req: Request, res: Response) => {
    const result = await processAccountLogin(req.body, req.ip || 'unknown');
    return res.status(result.statusCode).json(result.body);
  });

  // Email + License Key Verification (SHA-256 lookup in public.licenses)
  app.post('/api/licenses/verify-key', async (req: Request, res: Response) => {
    const result = await processVerifyLicenseKey(req.body, req.ip || 'unknown');
    return res.status(result.statusCode).json(result.body);
  });

  const methodNotAllowed = (_req: Request, res: Response) => {
    return res.status(405).json({ error: 'Method not allowed. Use POST.' });
  };
  app.all('/api/license-purchases/step1', methodNotAllowed);
  app.all('/api/create-order', methodNotAllowed);
  app.all('/api/razorpay/create-order', methodNotAllowed);
  app.all('/api/verify-payment', methodNotAllowed);
  app.all('/api/razorpay/verify', methodNotAllowed);
  app.all('/api/razorpay/payment-failed', methodNotAllowed);
  app.all('/api/account/login', methodNotAllowed);
  app.all('/api/licenses/verify-key', methodNotAllowed);

  app.use('/api', (_req: Request, res: Response) => {
    return res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith('/api')) {
      const status =
        typeof (err as { status?: unknown })?.status === 'number'
          ? (err as { status: number }).status
          : 500;
      const message = err instanceof Error ? err.message : 'Internal server error.';
      return res.status(status).json({ error: message });
    }
    return next(err);
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`ZenterPrime server listening on port ${port}`);
  });
}

void startServer();
