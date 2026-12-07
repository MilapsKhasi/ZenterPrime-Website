import type { IssuedLicenseDelivery, Step1PurchasePlan } from './licensingClient';

export const RAZORPAY_CHECKOUT_SCRIPT_URL = 'https://checkout.razorpay.com/v1/checkout.js';

export interface RazorpayPaymentSuccessResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

export interface RazorpayPaymentFailedEvent {
  error?: {
    code?: string;
    description?: string;
    source?: string;
    step?: string;
    reason?: string;
    metadata?: {
      order_id?: string;
      payment_id?: string;
    };
  };
}

export interface RazorpayCheckoutOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  prefill?: {
    name?: string;
    email?: string;
    contact?: string;
  };
  notes?: Record<string, string>;
  theme?: {
    color?: string;
  };
  modal?: {
    ondismiss?: () => void;
    escape?: boolean;
    confirm_close?: boolean;
  };
  handler: (response: RazorpayPaymentSuccessResponse) => void | Promise<void>;
}

export interface RazorpayInstance {
  open: () => void;
  close?: () => void;
  on: (event: 'payment.failed', handler: (response: RazorpayPaymentFailedEvent) => void) => void;
}

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayCheckoutOptions) => RazorpayInstance;
  }
}

let razorpayScriptPromise: Promise<boolean> | null = null;

/**
 * Loads Razorpay Standard Checkout JS once and caches the load promise.
 */
export function loadRazorpayCheckoutScript(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(false);
  }

  if (typeof window.Razorpay === 'function') {
    return Promise.resolve(true);
  }

  if (razorpayScriptPromise) {
    return razorpayScriptPromise;
  }

  razorpayScriptPromise = new Promise<boolean>((resolve) => {
    const existingScript = document.querySelector<HTMLScriptElement>(
      `script[src="${RAZORPAY_CHECKOUT_SCRIPT_URL}"]`
    );

    if (existingScript) {
      if (typeof window.Razorpay === 'function') {
        resolve(true);
        return;
      }
      const handleLoad = () => resolve(typeof window.Razorpay === 'function');
      const handleError = () => {
        razorpayScriptPromise = null;
        resolve(false);
      };
      existingScript.addEventListener('load', handleLoad, { once: true });
      existingScript.addEventListener('error', handleError, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = RAZORPAY_CHECKOUT_SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      resolve(typeof window.Razorpay === 'function');
    };
    script.onerror = () => {
      razorpayScriptPromise = null;
      resolve(false);
    };
    document.head.appendChild(script);
  });

  return razorpayScriptPromise;
}

export interface CreateRazorpayOrderRequest {
  purchaseId: string;
  plan: Step1PurchasePlan;
  email: string;
  businessName: string;
  couponCode?: string | null;
  zPin?: string;
  idempotencyKey?: string;
}

export interface CreateRazorpayOrderResponse {
  order_id?: string;
  orderId: string;
  amount?: number;
  amountPaise: number;
  amountInr: number;
  currency: string;
  keyId: string;
  planName: string;
  testMode?: boolean;
  zeroAmountActivated?: boolean;
  license?: IssuedLicenseDelivery;
}

export interface VerifyRazorpayPaymentRequest {
  purchaseId: string;
  plan: Step1PurchasePlan;
  email: string;
  businessName: string;
  couponCode?: string | null;
  zPin?: string;
  idempotencyKey?: string;
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

function parseJsonSafely<T>(rawText: string): T | null {
  try {
    return JSON.parse(rawText) as T;
  } catch {
    return null;
  }
}

function getPublicViteRazorpayKeyId(): string {
  const envMeta =
    (typeof import.meta !== 'undefined' &&
      (import.meta as { env?: Record<string, string | undefined> }).env) ||
    {};
  return (envMeta.VITE_RAZORPAY_KEY_ID || '').trim();
}

/**
 * Calls the backend order creation endpoint (/api/razorpay/create-order).
 * Plan pricing is always resolved authoritatively on the server.
 */
export async function createRazorpayOrder(
  payload: CreateRazorpayOrderRequest
): Promise<CreateRazorpayOrderResponse> {
  const maxAttempts = 3;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const response = await fetch('/api/razorpay/create-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        purchaseId: payload.purchaseId,
        plan: payload.plan,
        email: payload.email.trim().toLowerCase(),
        businessName: payload.businessName.trim(),
        ...(payload.couponCode ? { couponCode: payload.couponCode.trim().toUpperCase() } : {}),
        ...(payload.zPin ? { zPin: payload.zPin.trim() } : {}),
        ...(payload.idempotencyKey ? { idempotencyKey: payload.idempotencyKey } : {}),
      }),
    });

    const text = await response.text();
    const parsed = parseJsonSafely<
      Partial<CreateRazorpayOrderResponse> & { error?: string; success?: boolean }
    >(text);

    if (!parsed) {
      if (text.includes('Starting Server...') || text.includes('warmup_start_time')) {
        if (attempt < maxAttempts) {
          await new Promise((resolve) => setTimeout(resolve, 2000));
          continue;
        }
        throw new Error(
          'The payment server is still starting up. Please wait a few seconds and try again.'
        );
      }
      if (
        text.includes('__cookie_check') ||
        text.includes('_aistudio-iframe.js') ||
        response.url.includes('__cookie_check')
      ) {
        throw new Error(
          'Preview session check expired. Please reload the page and click Pay again.'
        );
      }
      if (text.trimStart().startsWith('<')) {
        throw new Error(
          'Payment API (/api/razorpay/create-order) is not active on this preview host yet.'
        );
      }
      throw new Error(`Unexpected response from payment server (HTTP ${response.status}).`);
    }

    if (response.status === 404) {
      throw new Error(
        'Razorpay payment backend (/api/razorpay/create-order) is not connected yet. Your reservation details remain safely saved.'
      );
    }

    if (!response.ok) {
      throw new Error(parsed.error || 'Unable to initialize Razorpay payment order.');
    }

    const resolvedKeyId = (parsed.keyId || getPublicViteRazorpayKeyId()).trim();

    if (parsed.zeroAmountActivated && parsed.license) {
      return {
        orderId: parsed.orderId || parsed.order_id || '',
        order_id: parsed.order_id || parsed.orderId || '',
        amount: 0,
        amountPaise: 0,
        amountInr: 0,
        currency: parsed.currency || 'INR',
        keyId: resolvedKeyId,
        planName: parsed.planName || parsed.license.planName,
        zeroAmountActivated: true,
        license: parsed.license,
      };
    }

    const resolvedOrderId = (parsed.orderId || parsed.order_id || '').trim();
    const resolvedAmountPaise =
      typeof parsed.amountPaise === 'number'
        ? parsed.amountPaise
        : typeof parsed.amount === 'number'
        ? parsed.amount
        : NaN;

    if (!resolvedOrderId || !resolvedKeyId || !Number.isFinite(resolvedAmountPaise)) {
      throw new Error('Incomplete Razorpay order details returned by server.');
    }

    return {
      order_id: resolvedOrderId,
      orderId: resolvedOrderId,
      amount: resolvedAmountPaise,
      amountPaise: resolvedAmountPaise,
      amountInr:
        typeof parsed.amountInr === 'number'
          ? parsed.amountInr
          : Math.round(resolvedAmountPaise / 100),
      currency: parsed.currency || 'INR',
      keyId: resolvedKeyId,
      planName: parsed.planName || payload.plan,
      testMode: parsed.testMode ?? resolvedKeyId.startsWith('rzp_test_'),
    };
  }

  throw new Error('Unable to reach payment backend server. Please try again.');
}

/**
 * Sends Razorpay payment confirmation to the backend for HMAC-SHA256 verification
 * and license issuance (/api/razorpay/verify).
 */
export async function verifyRazorpayPayment(
  payload: VerifyRazorpayPaymentRequest
): Promise<IssuedLicenseDelivery> {
  const response = await fetch('/api/razorpay/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      purchaseId: payload.purchaseId,
      plan: payload.plan,
      email: payload.email.trim().toLowerCase(),
      businessName: payload.businessName.trim(),
      ...(payload.couponCode ? { couponCode: payload.couponCode.trim().toUpperCase() } : {}),
      ...(payload.zPin ? { zPin: payload.zPin.trim() } : {}),
      ...(payload.idempotencyKey ? { idempotencyKey: payload.idempotencyKey } : {}),
      razorpay_order_id: payload.razorpay_order_id,
      razorpay_payment_id: payload.razorpay_payment_id,
      razorpay_signature: payload.razorpay_signature,
    }),
  });

  const text = await response.text();
  const parsed = parseJsonSafely<{
    success?: boolean;
    error?: string;
    license?: IssuedLicenseDelivery;
  }>(text);

  if (!parsed) {
    throw new Error(
      `Payment verification returned an unexpected response (HTTP ${response.status}). Please contact support with Payment ID ${payload.razorpay_payment_id}.`
    );
  }

  if (!response.ok || !parsed.license) {
    throw new Error(
      parsed.error ||
        `Payment verification failed. Reference Payment ID: ${payload.razorpay_payment_id}.`
    );
  }

  return parsed.license;
}

/**
 * Records a failed Razorpay payment attempt in license_payments (status = 'failed')
 * without issuing a license, keeping the reservation in 'reserved' state.
 */
export async function recordRazorpayPaymentFailure(payload: {
  razorpay_order_id: string;
  razorpay_payment_id?: string;
  reason?: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  if (!payload.razorpay_order_id) return;
  try {
    await fetch('/api/razorpay/payment-failed', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        razorpay_order_id: payload.razorpay_order_id,
        ...(payload.razorpay_payment_id
          ? { razorpay_payment_id: payload.razorpay_payment_id }
          : {}),
        ...(payload.reason ? { reason: payload.reason } : {}),
        ...(payload.metadata ? { metadata: payload.metadata } : {}),
      }),
    });
  } catch {
    // Non-blocking audit call
  }
}
