import { PaymentDetail } from '../types/app';
import { formatVND } from './format';
import { formatVNMoneySpeech } from './tts';

export type OrderValidationField =
  | 'customerName'
  | 'phone'
  | 'productName'
  | 'totalPrice'
  | 'depositAmount'
  | 'paymentSplit'
  | 'deliveryDate';

export interface OrderFieldIssue {
  field: OrderValidationField;
  message: string;
  speech: string;
  blocking?: boolean;
}

export interface TransferMismatchWarning {
  key: string;
  field: 'deposit' | 'remaining';
  enteredAmount: number;
  notifAmount: number;
  message: string;
}

export function computeOrderRemaining(
  totalPrice: number,
  shippingFee: number,
  depositAmount: number,
  shippingPayer: 'customer' | 'owner' = 'customer'
): number {
  const safeTotal = Number.isFinite(totalPrice) ? Math.max(0, totalPrice) : 0;
  const safeShip = Number.isFinite(shippingFee) ? Math.max(0, shippingFee) : 0;
  const safeDep = Number.isFinite(depositAmount) ? Math.max(0, depositAmount) : 0;
  const customerShip = shippingPayer === 'owner' ? 0 : safeShip;
  return Math.max(0, safeTotal + customerShip - safeDep);
}

export function computeOwnerNetAfterShipping(
  totalPrice: number,
  shippingFee: number,
  depositAmount: number,
  shippingPayer: 'customer' | 'owner' = 'customer'
): number {
  const safeTotal = Number.isFinite(totalPrice) ? Math.max(0, totalPrice) : 0;
  const safeShip = Number.isFinite(shippingFee) ? Math.max(0, shippingFee) : 0;
  const safeDep = Number.isFinite(depositAmount) ? Math.max(0, depositAmount) : 0;
  if (shippingPayer === 'owner') {
    return Math.max(0, safeTotal - safeDep - safeShip);
  }
  return Math.max(0, safeTotal + safeShip - safeDep);
}

export function validateOrderAmountRules(params: {
  totalPrice: number;
  shippingFee: number;
  shippingPayer?: 'customer' | 'owner';
  depositAmount: number;
  manualRemainingAmount: number;
  isRemainingManuallyEdited: boolean;
  paymentDeposit?: PaymentDetail;
  paymentRemaining?: PaymentDetail;
}): Partial<Record<'depositAmount' | 'paymentSplit', OrderFieldIssue>> {
  const issues: Partial<Record<'depositAmount' | 'paymentSplit', OrderFieldIssue>> = {};
  const shipPayer = params.shippingPayer || 'customer';
  const customerShip = shipPayer === 'owner' ? 0 : Math.max(0, params.shippingFee);
  const expectedTotal = Math.max(0, params.totalPrice) + customerShip;
  const effectiveDep = params.paymentDeposit
    ? Math.max(0, params.paymentDeposit.amount)
    : Math.max(0, params.depositAmount);
  const autoRemaining = computeOrderRemaining(
    params.totalPrice,
    params.shippingFee,
    effectiveDep,
    shipPayer
  );
  const effectiveRem = params.paymentRemaining
    ? Math.max(0, params.paymentRemaining.amount)
    : params.isRemainingManuallyEdited
      ? Math.max(0, params.manualRemainingAmount)
      : autoRemaining;

  if (params.totalPrice > 0 && effectiveDep > expectedTotal) {
    issues.depositAmount = {
      field: 'depositAmount',
      blocking: true,
      message: `Tiền cọc đang lớn hơn tổng tiền (${formatVND(effectiveDep)} > ${formatVND(expectedTotal)}).`,
      speech: `Anh Lương ơi, tiền cọc ${formatVNMoneySpeech(effectiveDep)} đang lớn hơn tổng tiền ${formatVNMoneySpeech(expectedTotal)} rồi anh, anh kiểm tra lại nhé`,
    };
  } else if (
    params.totalPrice > 0 &&
    (params.isRemainingManuallyEdited || Boolean(params.paymentRemaining)) &&
    effectiveDep + effectiveRem !== expectedTotal
  ) {
    issues.paymentSplit = {
      field: 'paymentSplit',
      blocking: false,
      message: `Cọc + Còn lại ≠ Tổng (${formatVND(effectiveDep)} + ${formatVND(effectiveRem)} = ${formatVND(effectiveDep + effectiveRem)} ≠ ${formatVND(expectedTotal)})`,
      speech: `Anh ơi, tiền cọc cộng còn lại không bằng tổng tiền ${formatVNMoneySpeech(expectedTotal)}, anh kiểm tra lại nhé`,
    };
  }

  return issues;
}

export function buildTransferPairKey(
  enteredAmount: number,
  notifAmount: number,
  field: 'deposit' | 'remaining'
): string {
  return `${Math.round(enteredAmount)}|${Math.round(notifAmount)}|${field}`;
}

export function compareTransferAmountMismatch(params: {
  enteredAmount: number;
  notifAmount: number;
  field: 'deposit' | 'remaining';
  acknowledgedPairs: Set<string>;
  isTransferMethod?: boolean;
  paymentVerified?: boolean;
  notifTimestampMs?: number;
  sessionStartedAtMs?: number;
  allowPrefillLinked?: boolean;
}): TransferMismatchWarning | null {
  if (params.isTransferMethod === false) {
    return null;
  }
  if (params.paymentVerified === false) {
    return null;
  }
  if (
    !params.allowPrefillLinked &&
    typeof params.sessionStartedAtMs === 'number' &&
    typeof params.notifTimestampMs === 'number' &&
    params.notifTimestampMs < params.sessionStartedAtMs
  ) {
    return null;
  }

  const entered = Math.round(params.enteredAmount);
  const notif = Math.round(params.notifAmount);
  if (!Number.isFinite(entered) || !Number.isFinite(notif) || entered <= 0 || notif <= 0) {
    return null;
  }
  if (entered === notif) {
    return null;
  }
  const key = buildTransferPairKey(entered, notif, params.field);
  if (params.acknowledgedPairs.has(key)) {
    return null;
  }
  return {
    key,
    field: params.field,
    enteredAmount: entered,
    notifAmount: notif,
    message: `Số tiền chưa khớp: Anh nhập ${formatVND(entered)} - Thông báo ngân hàng đọc được ${formatVND(notif)}`,
  };
}

