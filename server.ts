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
  processCreateRazorpayOrder,
  processVerifyRazorpayPayment,
} from './server/razorpayHandler.ts';

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    return res.json({
      ok: true,
      step1StorageConfigured: isStep1StorageConfigured(),
      razorpayConfigured: isRazorpayConfigured(),
    });
  });

  // Step 1 Customer Details Backend Storage -> public.license_purchases
  app.post('/api/license-purchases/step1', async (req: Request, res: Response) => {
    const result = await processStep1CustomerDetails(req.body, req.ip || 'unknown');
    return res.status(result.statusCode).json(result.body);
  });

  // Razorpay Order Creation (STEP 1)
  const handleCreateOrder = async (req: Request, res: Response) => {
    const result = await processCreateRazorpayOrder(req.body, req.ip || 'unknown');
    return res.status(result.statusCode).json(result.body);
  };
  app.post('/api/create-order', handleCreateOrder);
  app.post('/api/razorpay/create-order', handleCreateOrder);

  // Razorpay Signature Verification & License Issuance (STEP 3)
  const handleVerifyPayment = async (req: Request, res: Response) => {
    const result = await processVerifyRazorpayPayment(req.body, req.ip || 'unknown');
    return res.status(result.statusCode).json(result.body);
  };
  app.post('/api/verify-payment', handleVerifyPayment);
  app.post('/api/razorpay/verify', handleVerifyPayment);

  const methodNotAllowed = (_req: Request, res: Response) => {
    return res.status(405).json({ error: 'Method not allowed. Use POST.' });
  };
  app.all('/api/license-purchases/step1', methodNotAllowed);
  app.all('/api/create-order', methodNotAllowed);
  app.all('/api/razorpay/create-order', methodNotAllowed);
  app.all('/api/verify-payment', methodNotAllowed);
  app.all('/api/razorpay/verify', methodNotAllowed);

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
