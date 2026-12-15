import React, { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Contacts } from '@capacitor-community/contacts';
import { VIETNAMESE_BANKS } from '../data/banks';
import { OWNER_IDENTITY } from '../data/defaults';
import {
  AppSettings,
  BankAccountSaved,
  Customer,
  GlobalErrorAlert,
  InventoryItem,
  LearnedHabits,
  Order,
  ParsedTransferAlert,
  PaymentDetail,
  PaymentMethod,
  RemainingMethod,
} from '../types/app';
import { stripAccentsLower } from '../utils/assistantEngine';
import {
  compressImageFileToDataUrl,
  formatMoneyInput,
  formatVND,
  isValidVNPhone,
  normalizeVNPhoneInput,
  parseMoneyInput,
} from '../utils/format';
import {
  buildTransferPairKey,
  compareTransferAmountMismatch,
  computeOrderRemaining,
  OrderFieldIssue,
  OrderValidationField,
  TransferMismatchWarning,
  validateOrderAmountRules,
} from '../utils/orderFormLogic';
import { formatVNMoneySpeech } from '../utils/tts';
import { createUnifiedSpeechRecCtor } from '../utils/capacitorBridge';
import {
  matchCustomerDetails,
  parseVoiceOrderDraft,
} from '../utils/voiceBusinessParser';
import { Icon3D } from './Icon3D';
import { OrderActionBubble, useLongPressOrder } from './OrderActionBubble';
import { OsmMapModal } from './OsmMapModal';
import { BankLogoBadge, PaymentMethodBottomSheet } from './PaymentMethodBottomSheet';
import { registerBackModalHandler } from '../utils/backNavigation';
import {
  AllApiKeysExhaustedError,
  executeUnifiedOrderParse,
  hasConfiguredClientSlots,
  isNetworkConnected,
  ONLINE_AI_TIMEOUT_MS,
} from '../services/apiKeyManager';
import { audioTaskManager } from '../services/audioTaskManager';

const ORDER_DRAFT_STORAGE_KEY = 'vl_order_draft';

interface OrderDraftState {
  editingOrderId: string | null;
  editingOrderCode: string | null;
  prefillNotice: string;
  warranty: string;
  customerName: string;
  phone: string;
  address: string;
  productName: string;
  productImage: string;
  totalPriceStr: string;
  depositStr: string;
  depositMethod: PaymentMethod;
  shippingStr: string;
  remainingStr: string;
  isRemainingManuallyEdited: boolean;
  remainingMethod: RemainingMethod;
  deliveryDate: string;
  notes: string;
  selectedBankId: string;
  bankAccountNumber: string;
  bankAccountOwner: string;
  paymentDeposit?: PaymentDetail;
  paymentRemaining?: PaymentDetail;
  aiPasteText: string;
}

function loadOrderDraft(): Partial<OrderDraftState> | null {
  try {
    const raw =
      localStorage.getItem(ORDER_DRAFT_STORAGE_KEY) ||
      sessionStorage.getItem(ORDER_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OrderDraftState>;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function saveOrderDraft(draft: OrderDraftState) {
  const serialized = JSON.stringify(draft);
  try {
    sessionStorage.setItem(ORDER_DRAFT_STORAGE_KEY, serialized);
  } catch {
    try {
      sessionStorage.setItem(
        ORDER_DRAFT_STORAGE_KEY,
        JSON.stringify({ ...draft, productImage: '' })
      );
    } catch {
      // Ignore sessionStorage quota failure
    }
  }
  try {
    localStorage.setItem(ORDER_DRAFT_STORAGE_KEY, serialized);
  } catch {
    try {
      localStorage.setItem(
        ORDER_DRAFT_STORAGE_KEY,
        JSON.stringify({ ...draft, productImage: '' })
      );
    } catch {
      // Ignore localStorage quota failure
    }
  }
}

function clearOrderDraftStorage() {
  try {
    localStorage.removeItem(ORDER_DRAFT_STORAGE_KEY);
  } catch {
    // Ignore
  }
  try {
    sessionStorage.removeItem(ORDER_DRAFT_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export interface OrderPrefill {
  editingOrderId?: string;
  editingOrderCode?: string;
  customerName?: string;
  phone?: string;
  address?: string;
  productName?: string;
  productImage?: string;
  totalPrice?: number;
  depositAmount?: number;
  depositMethod?: PaymentMethod;
  remainingMethod?: RemainingMethod;
  shippingFee?: number;
  deliveryDate?: string;
  bankId?: string;
  bankName?: string;
  bankAccountNumber?: string;
  bankAccountOwner?: string;
  paymentDeposit?: PaymentDetail;
  paymentRemaining?: PaymentDetail;
  warranty?: string;
  notes?: string;
  autoFillNotice?: string;
}

type ValidationField = OrderValidationField | 'remainingAmount';

type FieldValidationIssue = Omit<OrderFieldIssue, 'field'> & {
  field: ValidationField;
};

interface TabOrdersProps {
  orders: Order[];
  customers: Customer[];
  inventory: InventoryItem[];
  savedBank: BankAccountSaved;
  settings: AppSettings;
  learnedHabits?: LearnedHabits | null;
  isActive?: boolean;
  prefill: OrderPrefill | null;
  onClearPrefill: () => void;
  onSaveOrder: (
    order: Omit<Order, 'id' | 'orderCode' | 'createdAt' | 'status'>,
    opts?: { skipActionTts?: boolean }
  ) => Order;
  onUpdateOrder?: (
    id: string,
    order: Omit<Order, 'id' | 'orderCode' | 'createdAt' | 'status'>,
    opts?: { skipActionTts?: boolean }
  ) => Order | null;
  onDeleteOrder?: (orderId: string) => void;
  onSaveBankAccount: (bank: BankAccountSaved) => void;
  onPreviewOrder: (order: Order) => void;
  onSpeakAction: (text: string) => void;
  onSpeakUrgent: (text: string) => void;
  onAfterSaveOrder?: (savedOrder: Order, isEdit: boolean) => void;
  onReportAppError?: (kind: GlobalErrorAlert['kind'], customMsg?: string) => void;
  onOpenShopSettings?: () => void;
  recentTransferAlert?: ParsedTransferAlert | null;
}

export const TabOrders: React.FC<TabOrdersProps> = ({
  orders,
  customers,
  inventory,
  savedBank,
  settings,
  learnedHabits,
  isActive = true,
  prefill,
  onClearPrefill,
  onSaveOrder,
  onUpdateOrder,
  onDeleteOrder,
  onSaveBankAccount,
  onPreviewOrder,
  onSpeakAction,
  onSpeakUrgent,
  onAfterSaveOrder,
  onReportAppError,
  onOpenShopSettings,
  recentTransferAlert,
}) => {
  const initialDraftRef = useRef<Partial<OrderDraftState> | null>(undefined);
  if (initialDraftRef.current === undefined) {
    initialDraftRef.current = loadOrderDraft();
  }
  const initialDraft = initialDraftRef.current;

  const [editingOrderId, setEditingOrderId] = useState<string | null>(
    initialDraft?.editingOrderId ?? null
  );
  const [editingOrderCode, setEditingOrderCode] = useState<string | null>(
    initialDraft?.editingOrderCode ?? null
  );
  const [prefillNotice, setPrefillNotice] = useState<string>(
    initialDraft?.prefillNotice ?? ''
  );
  const [habitFillNotice, setHabitFillNotice] = useState<string>('');
  const [warranty, setWarranty] = useState(initialDraft?.warranty ?? '');

  const [customerName, setCustomerName] = useState(initialDraft?.customerName ?? '');
  const [phone, setPhone] = useState(initialDraft?.phone ?? '');
  const [address, setAddress] = useState(initialDraft?.address ?? '');
  const [productName, setProductName] = useState(initialDraft?.productName ?? '');
  const [productImage, setProductImage] = useState(initialDraft?.productImage ?? '');

  const [totalPriceStr, setTotalPriceStr] = useState(initialDraft?.totalPriceStr ?? '');
  const [depositStr, setDepositStr] = useState(initialDraft?.depositStr ?? '');
  const [depositMethod, setDepositMethod] = useState<PaymentMethod>(
    initialDraft?.depositMethod ?? 'cash'
  );
  const [shippingStr, setShippingStr] = useState(initialDraft?.shippingStr ?? '');
  const [remainingStr, setRemainingStr] = useState(initialDraft?.remainingStr ?? '');
  const [isRemainingManuallyEdited, setIsRemainingManuallyEdited] = useState<boolean>(
    Boolean(initialDraft?.isRemainingManuallyEdited)
  );
  const [remainingMethod, setRemainingMethod] = useState<RemainingMethod>(
    initialDraft?.remainingMethod ?? 'cash'
  );
  const [deliveryDate, setDeliveryDate] = useState(
    () => initialDraft?.deliveryDate || new Date().toISOString().slice(0, 10)
  );
  const [notes, setNotes] = useState(initialDraft?.notes ?? '');

  const [selectedBankId, setSelectedBankId] = useState(
    initialDraft?.selectedBankId || savedBank.bankId || OWNER_IDENTITY.defaultBankId
  );
  const [bankAccountNumber, setBankAccountNumber] = useState(
    initialDraft?.bankAccountNumber || savedBank.accountNumber || OWNER_IDENTITY.defaultAccountNumber
  );
  const [bankAccountOwner, setBankAccountOwner] = useState(
    initialDraft?.bankAccountOwner || savedBank.accountOwner || OWNER_IDENTITY.accountOwner
  );

  const [paymentDeposit, setPaymentDeposit] = useState<PaymentDetail | undefined>(
    initialDraft?.paymentDeposit
  );
  const [paymentRemaining, setPaymentRemaining] = useState<PaymentDetail | undefined>(
    initialDraft?.paymentRemaining
  );
  const [activePaymentSheet, setActivePaymentSheet] = useState<'deposit' | 'remaining' | null>(null);

  const [aiPasteText, setAiPasteText] = useState(initialDraft?.aiPasteText ?? '');
  const [aiParsing, setAiParsing] = useState(false);
  const [aiError, setAiError] = useState('');
  const [isListeningVoice, setIsListeningVoice] = useState(false);

  const [showNameSug, setShowNameSug] = useState(false);
  const [showAddressSug, setShowAddressSug] = useState(false);
  const [showOrderMapModal, setShowOrderMapModal] = useState(false);
  const [contactPickerOpen, setContactPickerOpen] = useState(false);
  const [contactSearch, setContactSearch] = useState('');
  const [deviceContacts, setDeviceContacts] = useState<Array<{ name: string; phone: string }>>([]);
  const [loadingContacts, setLoadingContacts] = useState(false);
  const [contactError, setContactError] = useState('');

  useEffect(() => {
    if (!activePaymentSheet) return;
    return registerBackModalHandler('orders-payment-sheet', () => {
      setActivePaymentSheet(null);
      return true;
    });
  }, [activePaymentSheet]);

  useEffect(() => {
    if (!contactPickerOpen) return;
    return registerBackModalHandler('orders-contact-picker', () => {
      setContactPickerOpen(false);
      return true;
    });
  }, [contactPickerOpen]);

  const applyPickedContact = (pickedName: string, pickedPhone: string) => {
    const normalizedPhone = normalizeVNPhoneInput(pickedPhone);
    if (normalizedPhone) {
      setPhone(normalizedPhone);
      setFieldIssues((prev) => ({ ...prev, phone: undefined }));
    }
    if (!customerName.trim() && pickedName.trim()) {
      setCustomerName(pickedName.trim());
      setFieldIssues((prev) => ({ ...prev, customerName: undefined }));
    }
    setContactPickerOpen(false);
    onSpeakAction(
      `Đã điền số ${pickedName ? `của ${pickedName}` : normalizedPhone} từ danh bạ`
    );
  };

  const handlePickPhoneFromContacts = async () => {
    setContactError('');
    setContactSearch('');
    const shopList = customers
      .filter((c) => Boolean(c.phone && c.phone.trim()))
      .map((c) => ({ name: c.name, phone: c.phone }));

    if (Capacitor.isNativePlatform()) {
      try {
        const perm = await Contacts.checkPermissions();
        if (perm.contacts !== 'granted') {
          const req = await Contacts.requestPermissions();
          if (req.contacts !== 'granted') {
            setDeviceContacts(shopList);
            setContactError('Chưa cấp quyền Danh bạ trên máy — đang hiển thị danh sách khách của shop.');
            setContactPickerOpen(true);
            return;
          }
        }

        // Try native OS 1-tap Contact Picker first
        try {
          const picked = await Contacts.pickContact({
            projection: { name: true, phones: true },
          });
          const rawPhone = picked?.contact?.phones?.[0]?.number || '';
          const rawName = picked?.contact?.name?.display || '';
          if (rawPhone.trim()) {
            applyPickedContact(rawName, rawPhone);
            return;
          }
        } catch {
          // Some ROMs require Contacts.getContacts list modal instead of OS pickContact
        }

        setLoadingContacts(true);
        setContactPickerOpen(true);
        const res = await Contacts.getContacts({
          projection: { name: true, phones: true },
        });
        const list: Array<{ name: string; phone: string }> = [];
        const seen = new Set<string>();
        for (const c of res.contacts || []) {
          const display = c.name?.display || 'Liên hệ';
          for (const p of c.phones || []) {
            const num = normalizeVNPhoneInput(p.number || '');
            if (num && !seen.has(num)) {
              seen.add(num);
              list.push({ name: display, phone: num });
            }
          }
        }
        for (const sc of shopList) {
          const num = normalizeVNPhoneInput(sc.phone);
          if (num && !seen.has(num)) {
            seen.add(num);
            list.push({ name: sc.name, phone: num });
          }
        }
        setDeviceContacts(list);
      } catch {
        setDeviceContacts(shopList);
        setContactError('Không đọc được danh bạ thiết bị — đang hiển thị danh sách khách của shop.');
        setContactPickerOpen(true);
      } finally {
        setLoadingContacts(false);
      }
      return;
    }

    // Web preview fallback: pick from saved shop customer contacts
    setDeviceContacts(shopList);
    setContactPickerOpen(true);
  };

  // Real-time & submit validation state
  const [fieldIssues, setFieldIssues] = useState<Partial<Record<ValidationField, FieldValidationIssue>>>({});
  const [bypassedValidation, setBypassedValidation] = useState(false);
  const [acknowledgedTransferPairs, setAcknowledgedTransferPairs] = useState<string[]>([]);
  const [transferMismatch, setTransferMismatch] = useState<TransferMismatchWarning | null>(null);

  const lastSpokenIssueSigRef = useRef<string>('');
  const lastSpokenTransferSigRef = useRef<string>('');
  const pendingSubmitAfterTransferAckRef = useRef<boolean>(false);
  const liveDebounceRef = useRef<number | null>(null);
  const habitAutoPricedRef = useRef<string>('');
  const formRef = useRef<HTMLFormElement | null>(null);
  const skipInitialLiveSpeechRef = useRef(true);

  const { pressingOrderId, bubbleAnchor, closeBubble, getCardHandlers } = useLongPressOrder();

  useEffect(() => {
    if (!bubbleAnchor) return;
    return registerBackModalHandler('orders-action-bubble', () => {
      closeBubble();
      return true;
    });
  }, [bubbleAnchor, closeBubble]);

  const fieldRefs = useRef<Record<ValidationField, HTMLElement | null>>({
    customerName: null,
    phone: null,
    productName: null,
    totalPrice: null,
    depositAmount: null,
    remainingAmount: null,
    paymentSplit: null,
    deliveryDate: null,
  });

  const hasUnsavedDraft = Boolean(
    customerName.trim() ||
      phone.trim() ||
      address.trim() ||
      productName.trim() ||
      productImage ||
      totalPriceStr.trim() ||
      depositStr.trim() ||
      shippingStr.trim() ||
      warranty.trim() ||
      notes.trim() ||
      paymentDeposit ||
      paymentRemaining ||
      aiPasteText.trim()
  );

  // Auto-persist unsaved form draft so switching tabs, opening Phiếu bán hàng,
  // picking images, or returning to the app never wipes user input before Lưu đơn.
  useEffect(() => {
    if (!hasUnsavedDraft && !editingOrderId) {
      clearOrderDraftStorage();
      return;
    }
    saveOrderDraft({
      editingOrderId,
      editingOrderCode,
      prefillNotice,
      warranty,
      customerName,
      phone,
      address,
      productName,
      productImage,
      totalPriceStr,
      depositStr,
      depositMethod,
      shippingStr,
      remainingStr,
      isRemainingManuallyEdited,
      remainingMethod,
      deliveryDate,
      notes,
      selectedBankId,
      bankAccountNumber,
      bankAccountOwner,
      paymentDeposit,
      paymentRemaining,
      aiPasteText,
    });
  }, [
    hasUnsavedDraft,
    editingOrderId,
    editingOrderCode,
    prefillNotice,
    warranty,
    customerName,
    phone,
    address,
    productName,
    productImage,
    totalPriceStr,
    depositStr,
    depositMethod,
    shippingStr,
    remainingStr,
    isRemainingManuallyEdited,
    remainingMethod,
    deliveryDate,
    notes,
    selectedBankId,
    bankAccountNumber,
    bankAccountOwner,
    paymentDeposit,
    paymentRemaining,
    aiPasteText,
  ]);

  const resetOrderForm = () => {
    setEditingOrderId(null);
    setEditingOrderCode(null);
    setPrefillNotice('');
    setHabitFillNotice('');
    setFieldIssues({});
    setBypassedValidation(false);
    setTransferMismatch(null);
    pendingSubmitAfterTransferAckRef.current = false;
    habitAutoPricedRef.current = '';
    setCustomerName('');
    setPhone('');
    setAddress('');
    setProductName('');
    setProductImage('');
    setTotalPriceStr('');
    setDepositStr('');
    setShippingStr('');
    setRemainingStr('');
    setIsRemainingManuallyEdited(false);
    setDepositMethod('cash');
    setRemainingMethod('cash');
    setDeliveryDate(new Date().toISOString().slice(0, 10));
    setWarranty('');
    setNotes('');
    setAiPasteText('');
    setPaymentDeposit(undefined);
    setPaymentRemaining(undefined);
    clearOrderDraftStorage();
  };

  useEffect(() => {
    if (prefill) {
      const isEditingTarget = Boolean(prefill.editingOrderId);
      setEditingOrderId(prefill.editingOrderId || null);
      setEditingOrderCode(prefill.editingOrderCode || null);
      setPrefillNotice(prefill.autoFillNotice || '');
      setBypassedValidation(false);
      setFieldIssues({});
      if (isEditingTarget) {
        setCustomerName(prefill.customerName || '');
        setPhone(prefill.phone || '');
        setAddress(prefill.address || '');
        setProductName(prefill.productName || '');
        setProductImage(prefill.productImage || '');
        setTotalPriceStr(
          prefill.totalPrice && prefill.totalPrice > 0 ? formatMoneyInput(prefill.totalPrice) : ''
        );
        setDepositStr(
          prefill.depositAmount && prefill.depositAmount > 0
            ? formatMoneyInput(prefill.depositAmount)
            : ''
        );
        setShippingStr(
          prefill.shippingFee && prefill.shippingFee > 0
            ? formatMoneyInput(prefill.shippingFee)
            : ''
        );
        setWarranty(prefill.warranty || '');
        setNotes(prefill.notes || '');
      } else {
        if (prefill.customerName !== undefined) setCustomerName(prefill.customerName);
        if (prefill.phone !== undefined) setPhone(prefill.phone);
        if (prefill.address !== undefined) setAddress(prefill.address);
        if (prefill.productName !== undefined) setProductName(prefill.productName);
        if (prefill.productImage !== undefined) setProductImage(prefill.productImage);
        if (prefill.totalPrice !== undefined) {
          setTotalPriceStr(prefill.totalPrice > 0 ? formatMoneyInput(prefill.totalPrice) : '');
        }
        if (prefill.depositAmount !== undefined) {
          setDepositStr(prefill.depositAmount > 0 ? formatMoneyInput(prefill.depositAmount) : '');
        }
        if (prefill.shippingFee !== undefined) {
          setShippingStr(prefill.shippingFee > 0 ? formatMoneyInput(prefill.shippingFee) : '');
        }
        if (prefill.warranty !== undefined) setWarranty(prefill.warranty);
        if (prefill.notes !== undefined) setNotes(prefill.notes);
      }
      if (prefill.depositMethod) setDepositMethod(prefill.depositMethod);
      if (prefill.remainingMethod) setRemainingMethod(prefill.remainingMethod);
      if (prefill.deliveryDate) setDeliveryDate(prefill.deliveryDate);
      if (prefill.bankAccountNumber !== undefined) setBankAccountNumber(prefill.bankAccountNumber);
      if (prefill.bankAccountOwner !== undefined) setBankAccountOwner(prefill.bankAccountOwner);

      if (prefill.paymentDeposit) {
        setPaymentDeposit(prefill.paymentDeposit);
      } else if (prefill.depositAmount && prefill.depositAmount > 0) {
        const depMethod = prefill.depositMethod || 'cash';
        const matchedBank =
          VIETNAMESE_BANKS.find(
            (b) =>
              b.id === prefill.bankId ||
              (prefill.bankName && b.shortName.toLowerCase().includes(prefill.bankName.toLowerCase()))
          ) || VIETNAMESE_BANKS.find((b) => b.id === savedBank.bankId) || VIETNAMESE_BANKS[0];

        if (depMethod === 'transfer') {
          setSelectedBankId(matchedBank.id);
          setPaymentDeposit({
            method: 'transfer',
            amount: prefill.depositAmount,
            bankName: prefill.bankName || matchedBank.shortName,
            bankCode: matchedBank.code,
            bankLogo: matchedBank.logo,
            accountNumber: prefill.bankAccountNumber || savedBank.accountNumber,
            accountName: prefill.bankAccountOwner || savedBank.accountOwner,
          });
        } else {
          setPaymentDeposit({ method: 'cash', amount: prefill.depositAmount });
        }
      } else if (isEditingTarget) {
        setPaymentDeposit(undefined);
      }

      if (prefill.paymentRemaining) {
        setPaymentRemaining(prefill.paymentRemaining);
      } else if (isEditingTarget) {
        setPaymentRemaining(undefined);
      }

      const initTotal = prefill.totalPrice ?? 0;
      const initShip = prefill.shippingFee ?? 0;
      const initDep = prefill.depositAmount ?? 0;
      const autoRem = computeOrderRemaining(initTotal, initShip, initDep);
      if (prefill.paymentRemaining && prefill.paymentRemaining.amount !== autoRem) {
        setIsRemainingManuallyEdited(true);
        setRemainingStr(
          prefill.paymentRemaining.amount > 0
            ? formatMoneyInput(prefill.paymentRemaining.amount)
            : '0'
        );
      } else {
        setIsRemainingManuallyEdited(false);
        setRemainingStr(autoRem > 0 ? formatMoneyInput(autoRem) : initTotal > 0 ? '0' : '');
      }
      setTransferMismatch(null);
      onClearPrefill();
    }
  }, [prefill, onClearPrefill, savedBank]);

  const startEditingOrder = (order: Order) => {
    setEditingOrderId(order.id);
    setEditingOrderCode(order.orderCode);
    setPrefillNotice(
      `Đang sửa lại đơn #${order.orderCode} (lưu sẽ cập nhật trực tiếp, không tạo trùng).`
    );
    setHabitFillNotice('');
    setBypassedValidation(false);
    setFieldIssues({});
    setTransferMismatch(null);

    setCustomerName(order.customerName || '');
    setPhone(order.phone || '');
    setAddress(order.address || '');
    setProductName(order.productName || '');
    setProductImage(order.productImage || '');
    setTotalPriceStr(order.totalPrice > 0 ? formatMoneyInput(order.totalPrice) : '');
    setDepositStr(order.depositAmount > 0 ? formatMoneyInput(order.depositAmount) : '');
    setShippingStr(order.shippingFee > 0 ? formatMoneyInput(order.shippingFee) : '');
    setDepositMethod(order.depositMethod || 'cash');
    setRemainingMethod(order.remainingMethod || 'cash');
    setDeliveryDate(order.deliveryDate || new Date().toISOString().slice(0, 10));
    setWarranty(order.warranty || '');
    setNotes(order.notes || '');

    const matchedBank =
      VIETNAMESE_BANKS.find(
        (b) =>
          b.id === order.bankId ||
          (order.bankName && b.shortName.toLowerCase().includes(order.bankName.toLowerCase()))
      ) ||
      VIETNAMESE_BANKS.find((b) => b.id === savedBank.bankId) ||
      VIETNAMESE_BANKS[0];

    setSelectedBankId(matchedBank.id);
    setBankAccountNumber(order.bankAccountNumber || savedBank.accountNumber || '');
    setBankAccountOwner(order.bankAccountOwner || savedBank.accountOwner || OWNER_IDENTITY.accountOwner);

    if (order.paymentDeposit) {
      setPaymentDeposit(order.paymentDeposit);
    } else if (order.depositAmount > 0) {
      setPaymentDeposit(
        order.depositMethod === 'transfer'
          ? {
              method: 'transfer',
              amount: order.depositAmount,
              bankName: order.bankName || matchedBank.shortName,
              bankCode: matchedBank.code,
              bankLogo: matchedBank.logo,
              accountNumber: order.bankAccountNumber || savedBank.accountNumber,
              accountName: order.bankAccountOwner || savedBank.accountOwner,
            }
          : { method: 'cash', amount: order.depositAmount }
      );
    } else {
      setPaymentDeposit(undefined);
    }

    setPaymentRemaining(order.paymentRemaining);
    const autoRem = computeOrderRemaining(
      order.totalPrice || 0,
      order.shippingFee || 0,
      order.depositAmount || 0
    );
    const orderRem = order.paymentRemaining ? order.paymentRemaining.amount : order.remainingAmount;
    if (typeof orderRem === 'number' && orderRem !== autoRem) {
      setIsRemainingManuallyEdited(true);
      setRemainingStr(orderRem > 0 ? formatMoneyInput(orderRem) : '0');
    } else {
      setIsRemainingManuallyEdited(false);
      setRemainingStr(autoRem > 0 ? formatMoneyInput(autoRem) : order.totalPrice > 0 ? '0' : '');
    }

    onSpeakAction(`Mở sửa đơn ${order.orderCode} của ${order.customerName}`);
    window.setTimeout(() => {
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const totalPrice = parseMoneyInput(totalPriceStr);
  const depositAmount = parseMoneyInput(depositStr);
  const shippingFee = parseMoneyInput(shippingStr);
  const autoRemainingAmount = computeOrderRemaining(totalPrice, shippingFee, depositAmount);
  const manualRemainingAmount = parseMoneyInput(remainingStr);
  const remainingAmount = isRemainingManuallyEdited ? manualRemainingAmount : autoRemainingAmount;

  useEffect(() => {
    if (isRemainingManuallyEdited) return;
    const nextAuto = computeOrderRemaining(totalPrice, shippingFee, depositAmount);
    const nextStr = nextAuto > 0 ? formatMoneyInput(nextAuto) : totalPrice > 0 ? '0' : '';
    setRemainingStr(nextStr);
    setPaymentRemaining((prev) => (prev ? { ...prev, amount: nextAuto } : prev));
  }, [totalPrice, shippingFee, depositAmount, isRemainingManuallyEdited]);

  const selectedBank = VIETNAMESE_BANKS.find((b) => b.id === selectedBankId) || VIETNAMESE_BANKS[0];
  const usesTransfer = depositMethod === 'transfer' || remainingMethod === 'transfer';

  const validateLiveRules = (): Partial<Record<ValidationField, FieldValidationIssue>> => {
    const issues: Partial<Record<ValidationField, FieldValidationIssue>> = {};
    const amountIssues = validateOrderAmountRules({
      totalPrice,
      shippingFee,
      depositAmount,
      manualRemainingAmount,
      isRemainingManuallyEdited,
      paymentDeposit,
      paymentRemaining,
    });
    if (amountIssues.depositAmount) {
      issues.depositAmount = amountIssues.depositAmount;
    }
    if (amountIssues.paymentSplit) {
      issues.paymentSplit = amountIssues.paymentSplit;
    }

    if (phone.trim()) {
      const hasLetters = /[a-zA-Z]/.test(phone);
      if (hasLetters || !isValidVNPhone(phone)) {
        issues.phone = {
          field: 'phone',
          message: 'SĐT phải hợp lệ dạng 0xxxxxxxxx hoặc +84xxxxxxxxx.',
          speech: 'SĐT anh nhập chưa đúng định dạng Việt Nam',
        };
      }
    }

    const todayIso = new Date().toISOString().slice(0, 10);
    if (deliveryDate && deliveryDate < todayIso && !editingOrderId) {
      issues.deliveryDate = {
        field: 'deliveryDate',
        message: `Ngày giao ${deliveryDate} là ngày đã qua.`,
        speech: 'Ngày giao anh chọn đã qua rồi anh',
      };
    }

    return issues;
  };

  const evaluateTransferMismatch = (): TransferMismatchWarning | null => {
    if (editingOrderId || !recentTransferAlert || recentTransferAlert.amount <= 0) {
      return null;
    }
    const ackSet = new Set(acknowledgedTransferPairs);
    const effectiveDep = paymentDeposit ? paymentDeposit.amount : depositAmount;
    const effectiveRem = paymentRemaining ? paymentRemaining.amount : remainingAmount;

    if (
      effectiveDep > 0 &&
      (depositMethod === 'transfer' || paymentDeposit?.method === 'transfer' || Boolean(recentTransferAlert))
    ) {
      return compareTransferAmountMismatch({
        enteredAmount: effectiveDep,
        notifAmount: recentTransferAlert.amount,
        field: 'deposit',
        acknowledgedPairs: ackSet,
      });
    }
    if (
      effectiveRem > 0 &&
      (remainingMethod === 'transfer' || paymentRemaining?.method === 'transfer')
    ) {
      return compareTransferAmountMismatch({
        enteredAmount: effectiveRem,
        notifAmount: recentTransferAlert.amount,
        field: 'remaining',
        acknowledgedPairs: ackSet,
      });
    }
    return null;
  };

  const runDeferredValidation = (fromBlur = false) => {
    const liveIssues = validateLiveRules();
    setFieldIssues((prev) => {
      const merged: Partial<Record<ValidationField, FieldValidationIssue>> = { ...liveIssues };
      if (prev.customerName && !customerName.trim()) merged.customerName = prev.customerName;
      if (prev.productName && !productName.trim()) merged.productName = prev.productName;
      if (prev.totalPrice && totalPrice <= 0) merged.totalPrice = prev.totalPrice;
      return merged;
    });

    const firstLive =
      liveIssues.depositAmount ||
      liveIssues.paymentSplit ||
      liveIssues.phone ||
      liveIssues.deliveryDate;

    if (firstLive) {
      const sig = `${firstLive.field}:${firstLive.message}`;
      if (lastSpokenIssueSigRef.current !== sig && (!bypassedValidation || firstLive.blocking)) {
        lastSpokenIssueSigRef.current = sig;
        onSpeakUrgent(firstLive.speech);
      }
    } else {
      lastSpokenIssueSigRef.current = '';
    }

    const mismatch = evaluateTransferMismatch();
    setTransferMismatch(mismatch);
    if (mismatch && (fromBlur || lastSpokenTransferSigRef.current !== mismatch.key)) {
      if (lastSpokenTransferSigRef.current !== mismatch.key) {
        lastSpokenTransferSigRef.current = mismatch.key;
        onSpeakUrgent(mismatch.message);
      }
    } else if (!mismatch) {
      lastSpokenTransferSigRef.current = '';
    }
  };

  // Deferred check: ONLY runs after >=1000ms typing pause (1150ms) or explicit field blur — never shakes/alerts mid-typing
  useEffect(() => {
    if (!isActive) return;
    if (skipInitialLiveSpeechRef.current) {
      skipInitialLiveSpeechRef.current = false;
      return;
    }
    if (liveDebounceRef.current) window.clearTimeout(liveDebounceRef.current);

    liveDebounceRef.current = window.setTimeout(() => {
      runDeferredValidation(false);
    }, 1150);

    return () => {
      if (liveDebounceRef.current) window.clearTimeout(liveDebounceRef.current);
    };
  }, [
    isActive,
    totalPrice,
    depositAmount,
    shippingFee,
    remainingAmount,
    isRemainingManuallyEdited,
    depositMethod,
    remainingMethod,
    paymentDeposit,
    paymentRemaining,
    phone,
    deliveryDate,
    editingOrderId,
    bypassedValidation,
    recentTransferAlert,
    acknowledgedTransferPairs,
  ]);

  // Habit Learning: Auto-fill price for top-sold machine if price is currently blank
  useEffect(() => {
    if (!isActive || !learnedHabits?.topProduct) return;
    const typedNorm = stripAccentsLower(productName);
    const topNorm = stripAccentsLower(learnedHabits.topProduct.name);
    if (
      typedNorm.length >= 4 &&
      (typedNorm === topNorm || topNorm.includes(typedNorm) || typedNorm.includes(topNorm)) &&
      totalPrice <= 0 &&
      habitAutoPricedRef.current !== topNorm
    ) {
      habitAutoPricedRef.current = topNorm;
      const p = learnedHabits.topProduct.typicalPrice;
      if (p > 0) {
        setTotalPriceStr(formatMoneyInput(p));
        const msg = `Anh hay bán ${learnedHabits.topProduct.name}, em tự điền giá ${formatVNMoneySpeech(p)} luôn nhé.`;
        setHabitFillNotice(msg);
        onSpeakAction(msg);
      }
    }
  }, [isActive, productName, totalPrice, learnedHabits]);

  const matchingCustomers = customers.filter(
    (c) =>
      customerName.trim().length > 0 &&
      (c.name.toLowerCase().includes(customerName.toLowerCase()) || c.phone.includes(customerName))
  );

  const uniqueAddresses = Array.from(
    new Set([
      ...customers.map((c) => c.address).filter(Boolean),
      'Đường Tên Lửa, Bình Trị Đông B, Bình Tân, TP.HCM',
      'Kinh Dương Vương, An Lạc, Bình Tân, TP.HCM',
      'Quốc Lộ 1A, Bình Hưng Hòa, Bình Tân, TP.HCM',
      '293 Nguyễn Văn Linh, Phúc Lợi, Long Biên, Hà Nội',
    ])
  ).filter((a) => address.trim().length > 0 && a.toLowerCase().includes(address.toLowerCase()));

  const applyAiParsedOrder = (parsed: Record<string, unknown>) => {
    if (typeof parsed.customerName === 'string' && parsed.customerName) setCustomerName(parsed.customerName);
    if (typeof parsed.phone === 'string' && parsed.phone) setPhone(parsed.phone);
    if (typeof parsed.address === 'string' && parsed.address) setAddress(parsed.address);
    if (typeof parsed.productName === 'string' && parsed.productName) {
      setProductName(parsed.productName);
      const matchedInv = inventory.find((i) =>
        i.name.toLowerCase().includes(String(parsed.productName).toLowerCase())
      );
      if (matchedInv?.imageUrl) setProductImage(matchedInv.imageUrl);
    }
    if (typeof parsed.totalPrice === 'number' && parsed.totalPrice > 0) {
      setTotalPriceStr(formatMoneyInput(parsed.totalPrice));
    }
    if (typeof parsed.depositAmount === 'number' && parsed.depositAmount > 0) {
      setDepositStr(formatMoneyInput(parsed.depositAmount));
    }
    if (typeof parsed.shippingFee === 'number' && parsed.shippingFee > 0) {
      setShippingStr(formatMoneyInput(parsed.shippingFee));
    }
    if (parsed.paymentType === 'cash') setDepositMethod('cash');
    if (parsed.paymentType === 'transfer') setDepositMethod('transfer');
    if (typeof parsed.bankName === 'string' && parsed.bankName) {
      const foundBank = VIETNAMESE_BANKS.find(
        (b) =>
          b.shortName.toLowerCase().includes(String(parsed.bankName).toLowerCase()) ||
          b.code.toLowerCase() === String(parsed.bankName).toLowerCase()
      );
      if (foundBank) setSelectedBankId(foundBank.id);
    }
    if (typeof parsed.warranty === 'string' && parsed.warranty) setWarranty(parsed.warranty);
    if (typeof parsed.notes === 'string' && parsed.notes) setNotes(parsed.notes);
    onSpeakAction('Đã phân tích và điền thông tin đơn hàng');
  };

  const tryParseOrderLocally = (content: string): boolean => {
    const draft = parseVoiceOrderDraft(
      `tạo đơn ${content}`,
      customers,
      inventory,
      savedBank,
      null
    );
    const phoneHit = content.match(/\b(0\d{9,10})\b/)?.[1];
    const matchedCust = draft?.customerName
      ? matchCustomerDetails(draft.customerName, customers)
      : null;

    if (draft && (draft.customerName || draft.productName || draft.totalPrice > 0)) {
      applyAiParsedOrder({
        customerName: matchedCust?.name || draft.customerName || '',
        phone: phoneHit || matchedCust?.phone || draft.phone || '',
        address: matchedCust?.address || draft.address || '',
        productName: draft.productName || '',
        totalPrice: draft.totalPrice || 0,
        depositAmount: draft.depositAmount || 0,
        shippingFee: draft.shippingFee || 0,
        paymentType: draft.depositMethod || 'cash',
        bankName: draft.bankName,
        warranty: draft.warranty || '',
      });
      return true;
    }
    return false;
  };

  const handleAiParseText = async (overrideText?: string) => {
    const content = (overrideText ?? aiPasteText).trim();
    if (!content) return;
    setAiError('');

    const connected = await isNetworkConnected();
    if (!connected) {
      tryParseOrderLocally(content);
      onReportAppError?.('wifi_offline');
      return;
    }

    // Only run local-first short-circuit when user explicitly chose [Tự động] mode
    if (settings.onlinePriorityMode === 'auto' && settings.apiSaverMode) {
      const localSuccess = tryParseOrderLocally(content);
      if (localSuccess) return;
    }

    setAiParsing(true);
    try {
      if (hasConfiguredClientSlots()) {
        try {
          const unified = await executeUnifiedOrderParse({ text: content });
          applyAiParsedOrder(unified.order || {});
          return;
        } catch (err: unknown) {
          if (err instanceof AllApiKeysExhaustedError) {
            onReportAppError?.('api_key_expired', err.message);
            tryParseOrderLocally(content);
            return;
          }
        }
      }

      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), ONLINE_AI_TIMEOUT_MS);
      try {
        const res = await fetch('/api/ai/parse-order', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: content,
            preferredProvider: settings.preferredAiProvider || 'gemini',
          }),
          signal: controller.signal,
        });
        const data = await res.json();
        if (res.status === 429 || data.quotaExhausted) {
          onReportAppError?.('api_key_expired');
          tryParseOrderLocally(content);
          return;
        }
        if (!res.ok || !data.ok) {
          onReportAppError?.('api_key_expired');
          tryParseOrderLocally(content);
          return;
        }
        applyAiParsedOrder(data.order || {});
      } finally {
        window.clearTimeout(timer);
      }
    } catch {
      const stillConnected = await isNetworkConnected();
      onReportAppError?.(stillConnected ? 'api_key_expired' : 'wifi_offline');
      tryParseOrderLocally(content);
    } finally {
      setAiParsing(false);
    }
  };

  const handleAiScanImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const connected = await isNetworkConnected();
    if (!connected) {
      onReportAppError?.('wifi_offline');
      return;
    }
    setAiParsing(true);
    setAiError('');
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const imgData = typeof reader.result === 'string' ? reader.result : '';
        if (hasConfiguredClientSlots()) {
          try {
            const unified = await executeUnifiedOrderParse({
              imageBase64: imgData,
              mimeType: file.type || 'image/jpeg',
            });
            applyAiParsedOrder(unified.order || {});
            return;
          } catch (err: unknown) {
            if (err instanceof AllApiKeysExhaustedError) {
              onReportAppError?.('api_key_expired', err.message);
              return;
            }
          }
        }

        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), ONLINE_AI_TIMEOUT_MS);
        try {
          const res = await fetch('/api/ai/parse-order', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              imageBase64: imgData,
              mimeType: file.type || 'image/jpeg',
            }),
            signal: controller.signal,
          });
          const data = await res.json();
          if (res.status === 429 || data.quotaExhausted || !res.ok || !data.ok) {
            onReportAppError?.('api_key_expired');
            return;
          }
          applyAiParsedOrder(data.order || {});
        } finally {
          window.clearTimeout(timer);
        }
      } catch {
        const stillConnected = await isNetworkConnected();
        onReportAppError?.(stillConnected ? 'api_key_expired' : 'wifi_offline');
      } finally {
        setAiParsing(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleVoiceOrder = () => {
    const SpeechRec = createUnifiedSpeechRecCtor();

    if (!SpeechRec) {
      setAiError('Trình duyệt này chưa hỗ trợ thu âm trực tiếp. Anh hãy dán chữ hoặc dùng trên Android APK.');
      return;
    }

    const recognition = new SpeechRec();
    recognition.lang = 'vi-VN';
    recognition.interimResults = false;
    setIsListeningVoice(true);
    setAiError('');
    audioTaskManager.beginListening(true);
    onSpeakAction('Đang nghe anh đọc thông tin đơn hàng');

    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript || '';
      if (transcript) {
        setAiPasteText(transcript);
        handleAiParseText(transcript);
      }
    };
    recognition.onerror = (ev) => {
      setIsListeningVoice(false);
      audioTaskManager.endListening();
      if (ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed') {
        onReportAppError?.('mic_permission');
      } else {
        setAiError('Không nhận được giọng nói. Anh chạm mic nói lại giúp em nhé.');
        onSpeakUrgent('Em chưa nghe rõ giọng nói, anh bấm thử lại giùm em nhé');
      }
    };
    recognition.onend = () => {
      setIsListeningVoice(false);
      audioTaskManager.endListening();
    };
    try {
      recognition.start();
    } catch {
      setIsListeningVoice(false);
      audioTaskManager.endListening();
    }
  };

  const handleProductImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFileToDataUrl(file);
      setProductImage(compressed);
    } catch {
      // Ignore invalid image file
    }
  };

  const focusField = (field: ValidationField) => {
    const el = fieldRefs.current[field];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (typeof (el as HTMLInputElement).focus === 'function') {
        (el as HTMLInputElement).focus();
      }
    }
  };

  const collectSubmitIssues = (): Partial<Record<ValidationField, FieldValidationIssue>> => {
    const issues = validateLiveRules();

    if (!customerName.trim()) {
      issues.customerName = {
        field: 'customerName',
        message: 'Anh chưa nhập tên khách hàng.',
        speech: 'Anh chưa nhập tên khách',
      };
    }

    if (!phone.trim()) {
      issues.phone = {
        field: 'phone',
        message: 'Anh chưa nhập SĐT khách (SĐT phải đủ 10 số).',
        speech: 'SĐT anh nhập sai rồi, SĐT phải 10 số',
      };
    }

    if (!productName.trim()) {
      issues.productName = {
        field: 'productName',
        message: 'Anh chưa nhập tên máy.',
        speech: 'Anh chưa nhập tên máy',
      };
    }

    if (totalPrice <= 0) {
      issues.totalPrice = {
        field: 'totalPrice',
        message: 'Giá bán máy đang bằng 0 hoặc còn trống.',
        speech: 'Anh chưa nhập giá máy kìa',
      };
    }

    return issues;
  };

  const executeOrderSave = () => {
    const finalDepositMethod = paymentDeposit?.method || depositMethod;
    const finalDepositAmount = paymentDeposit ? paymentDeposit.amount : depositAmount;
    const finalRemainingMethod = paymentRemaining?.method || remainingMethod;
    const finalRemainingAmount = paymentRemaining ? paymentRemaining.amount : remainingAmount;

    const transferDetail =
      paymentDeposit?.method === 'transfer'
        ? paymentDeposit
        : paymentRemaining?.method === 'transfer'
          ? paymentRemaining
          : undefined;

    if (transferDetail?.accountNumber) {
      onSaveBankAccount({
        bankId: (transferDetail.bankCode || selectedBank.id).toLowerCase(),
        bankName: transferDetail.bankName || selectedBank.shortName,
        accountNumber: transferDetail.accountNumber,
        accountOwner: transferDetail.accountName || OWNER_IDENTITY.accountOwner,
      });
    } else if (usesTransfer && bankAccountNumber.trim()) {
      onSaveBankAccount({
        bankId: selectedBank.id,
        bankName: selectedBank.shortName,
        accountNumber: bankAccountNumber.trim(),
        accountOwner: bankAccountOwner.trim() || OWNER_IDENTITY.accountOwner,
      });
    }

    const orderPayload: Omit<Order, 'id' | 'orderCode' | 'createdAt' | 'status'> = {
      customerName: customerName.trim() || 'Khách lẻ',
      phone: phone.trim() || '0900000000',
      address: address.trim(),
      productName: productName.trim() || 'Máy chưa đặt tên',
      productImage: productImage || undefined,
      totalPrice,
      depositAmount: finalDepositAmount,
      depositMethod: finalDepositMethod,
      shippingFee,
      remainingAmount: finalRemainingAmount,
      remainingMethod: finalRemainingMethod,
      deliveryDate,
      bankId: transferDetail
        ? (transferDetail.bankCode || selectedBank.id).toLowerCase()
        : selectedBank.id,
      bankName: transferDetail
        ? transferDetail.bankName
        : selectedBank.shortName,
      bankAccountNumber: transferDetail
        ? transferDetail.accountNumber
        : bankAccountNumber.trim() || savedBank.accountNumber,
      bankAccountOwner: transferDetail
        ? transferDetail.accountName
        : bankAccountOwner.trim() || OWNER_IDENTITY.accountOwner,
      paymentDeposit,
      paymentRemaining,
      warranty: warranty.trim() || undefined,
      notes: notes.trim() || undefined,
    };

    const wasEdit = Boolean(editingOrderId && onUpdateOrder);
    const saved =
      wasEdit && editingOrderId && onUpdateOrder
        ? onUpdateOrder(editingOrderId, orderPayload, { skipActionTts: true })
        : onSaveOrder(orderPayload, { skipActionTts: true });

    resetOrderForm();

    if (saved && onAfterSaveOrder) {
      onAfterSaveOrder(saved, wasEdit);
    } else {
      onSpeakAction('Đã lưu đơn hàng và cập nhật sang danh sách khách');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const issues = collectSubmitIssues();
    const issueList = Object.values(issues).filter((x): x is FieldValidationIssue => Boolean(x));

    // Strictly block saving if deposit > total + shipping (NEVER allow bypass)
    if (issues.depositAmount) {
      setFieldIssues(issues);
      onSpeakUrgent(issues.depositAmount.speech);
      focusField('depositAmount');
      return;
    }

    if (issueList.length > 0 && !bypassedValidation) {
      setFieldIssues(issues);
      const firstIssue = issueList[0];
      onSpeakUrgent(firstIssue.speech);
      focusField(firstIssue.field);
      return;
    }

    const mismatch = evaluateTransferMismatch();
    if (mismatch) {
      pendingSubmitAfterTransferAckRef.current = true;
      setTransferMismatch(mismatch);
      onSpeakUrgent(mismatch.message);
      return;
    }

    executeOrderSave();
  };

  const renderFieldErrorBubble = (field: ValidationField) => {
    const issue = fieldIssues[field];
    if (!issue) return null;
    const isStrictBlock = Boolean(issue.blocking) || field === 'depositAmount';
    return (
      <div className="mt-1.5 p-2.5 rounded-2xl bg-red-500/20 border border-red-400/80 text-red-900 dark:text-red-100 text-[11px] font-extrabold space-y-2 shadow-lg backdrop-blur-md">
        <p>⚠️ {issue.message}</p>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => {
              setBypassedValidation(false);
              focusField(field);
            }}
            className="btn-glass-secondary px-2.5 py-1 text-[11px] font-extrabold cursor-pointer"
          >
            Sửa ngay
          </button>
          {!isStrictBlock && (
            <button
              type="button"
              onClick={() => {
                setBypassedValidation(true);
                setFieldIssues({});
                executeOrderSave();
              }}
              className="btn-glass-3d px-2.5 py-1 text-[11px] font-extrabold cursor-pointer"
            >
              Vẫn lưu - Tôi biết rồi
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* AI Smart Order Parser Card */}
      <div className="app-card p-5 space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Icon3D name="sparkle" size={48} />
            <div>
              <h2 className="text-base font-extrabold">Tạo đơn bằng AI thông minh</h2>
              <p className="text-xs app-text-muted">
                Dán tin nhắn Zalo, nói giọng nói hoặc quét ảnh — Ưu tiên phân tích nội bộ không tốn API Key.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleVoiceOrder}
              className={`${isListeningVoice ? 'btn-glass-3d' : 'btn-glass-secondary'} min-h-[42px] px-3.5 py-2 text-xs font-bold flex items-center gap-2 cursor-pointer whitespace-nowrap`}
            >
              <Icon3D name="mic" size={28} />
              <span>{isListeningVoice ? 'Đang nghe...' : 'Giọng nói tạo đơn'}</span>
            </button>
            <label className="btn-glass-secondary min-h-[42px] px-3.5 py-2 text-xs font-bold flex items-center gap-2 cursor-pointer whitespace-nowrap">
              <Icon3D name="camera" size={28} />
              <span>Quét ảnh đơn</span>
              <input type="file" accept="image/*" onChange={handleAiScanImage} className="hidden" />
            </label>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <textarea
            rows={2}
            value={aiPasteText}
            onChange={(e) => setAiPasteText(e.target.value)}
            placeholder='VD: "Anh Sơn 0909123456 ở Bình Tân chốt máy chặt da giá 5tr cọc 500k chuyển khoản ACB"'
            className="flex-1 p-3.5 text-sm app-input resize-none"
          />
          <button
            type="button"
            onClick={() => handleAiParseText()}
            disabled={aiParsing || !aiPasteText.trim()}
            className="btn-glass-3d min-h-[48px] px-5 text-sm font-bold flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            <Icon3D name="sparkle" size={28} className={aiParsing ? 'animate-spin' : ''} />
            <span>{aiParsing ? 'Đang phân tích...' : 'Phân tích & Điền'}</span>
          </button>
        </div>
        {aiError && <p className="text-xs text-red-600 font-bold">{aiError}</p>}
      </div>

      {/* Main Order Form & Saved Orders */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        <form
          ref={formRef}
          noValidate
          onSubmit={handleSubmit}
          className="lg:col-span-2 app-card p-5 md:p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/40 pb-3">
            <div className="flex items-center gap-3">
              <Icon3D name="orders" size={36} />
              <h2 className="text-lg font-extrabold">
                {editingOrderId
                  ? `Đang sửa đơn #${editingOrderCode || ''}`
                  : 'Thông tin đơn hàng mới'}
              </h2>
            </div>
            <div className="flex items-center gap-2">
              {editingOrderId ? (
                <button
                  type="button"
                  onClick={() => {
                    resetOrderForm();
                    onSpeakAction('Đã hủy sửa đơn');
                  }}
                  className="btn-glass-secondary min-h-[32px] px-3 text-xs font-bold cursor-pointer"
                >
                  Hủy sửa
                </button>
              ) : hasUnsavedDraft ? (
                <button
                  type="button"
                  onClick={() => {
                    resetOrderForm();
                    onSpeakAction('Đã xóa nháp đơn hàng');
                  }}
                  className="btn-glass-secondary min-h-[32px] px-3 text-xs font-bold cursor-pointer"
                >
                  Xóa nháp
                </button>
              ) : null}
              <span className="text-xs app-text-muted font-semibold">
                {editingOrderId ? 'Lưu đè vào đơn cũ (không tạo trùng)' : 'Lưu xong tự đọc lại đơn'}
              </span>
            </div>
          </div>

          {/* Fixed Seller Identity Auto-filled (Part 2) */}
          <div className="app-card-muted px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <Icon3D name="bank" size={28} />
              <span className="font-bold truncate">
                Người bán (tự điền): <strong>{settings.ownerName || OWNER_IDENTITY.fullName}</strong> ·{' '}
                {settings.shopAddress || OWNER_IDENTITY.shopAddress}
              </span>
            </div>
            <span className="font-mono font-extrabold text-violet-700 dark:text-violet-300 shrink-0">
              {savedBank.bankName} · {savedBank.accountNumber}
            </span>
          </div>

          {prefillNotice && (
            <div className="p-3 rounded-2xl bg-violet-500/20 border border-white/70 text-xs font-extrabold text-violet-900 dark:text-violet-100">
              {prefillNotice}
            </div>
          )}

          {habitFillNotice && (
            <div className="p-3 rounded-2xl bg-emerald-500/18 border border-emerald-400/60 text-xs font-extrabold text-emerald-900 dark:text-emerald-100">
              💡 {habitFillNotice}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
            <div className="space-y-1.5">
              <label className="text-xs font-bold">Tên khách hàng</label>
              <input
                ref={(el) => {
                  fieldRefs.current.customerName = el;
                }}
                type="text"
                value={customerName}
                onFocus={() => setShowNameSug(true)}
                onBlur={() => setTimeout(() => setShowNameSug(false), 180)}
                onChange={(e) => {
                  setCustomerName(e.target.value);
                  setShowNameSug(true);
                  setBypassedValidation(false);
                }}
                placeholder="Nhập tên khách..."
                className={`w-full min-h-[44px] px-3.5 text-sm app-input scroll-mt-16 ${
                  fieldIssues.customerName ? 'input-error-shake' : ''
                }`}
              />
              {renderFieldErrorBubble('customerName')}
              {showNameSug && matchingCustomers.length > 0 && (
                <div className="w-full mt-1.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-lg overflow-hidden divide-y divide-slate-100 dark:divide-slate-800">
                  {matchingCustomers.slice(0, 4).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        setCustomerName(c.name);
                        setPhone(c.phone);
                        if (c.address) setAddress(c.address);
                        setShowNameSug(false);
                      }}
                      className="w-full px-3.5 py-2.5 text-left text-xs hover:bg-violet-50 dark:hover:bg-slate-800 flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="font-bold truncate">{c.name}</span>
                      <span className="font-mono app-text-muted shrink-0">{c.phone}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold">Số điện thoại / Zalo</label>
              <div className="flex items-center gap-1.5">
                <input
                  ref={(el) => {
                    fieldRefs.current.phone = el;
                  }}
                  type="tel"
                  value={phone}
                  onChange={(e) => {
                    setPhone(normalizeVNPhoneInput(e.target.value));
                    setBypassedValidation(false);
                    if (fieldIssues.phone) {
                      setFieldIssues((prev) => ({ ...prev, phone: undefined }));
                    }
                  }}
                  onBlur={() => {
                    if (phone.trim()) {
                      setPhone((prev) => normalizeVNPhoneInput(prev));
                    }
                    runDeferredValidation(true);
                  }}
                  placeholder="+84909xxxxxx hoặc 0909xxxxxx"
                  className={`flex-1 min-w-0 min-h-[44px] px-3.5 text-sm font-mono app-input scroll-mt-16 ${
                    fieldIssues.phone ? 'input-error-shake' : ''
                  }`}
                />
                <button
                  type="button"
                  onClick={handlePickPhoneFromContacts}
                  title="Chọn số từ Danh bạ điện thoại"
                  aria-label="Mở danh bạ điện thoại"
                  className="btn-glass-secondary min-h-[44px] px-3 flex items-center gap-1 text-xs font-extrabold cursor-pointer shrink-0"
                >
                  <span>📒</span>
                  <span className="hidden sm:inline">Danh bạ</span>
                </button>
              </div>
              {renderFieldErrorBubble('phone')}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold">Địa chỉ giao máy</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={address}
                onFocus={() => setShowAddressSug(true)}
                onBlur={() => setTimeout(() => setShowAddressSug(false), 180)}
                onChange={(e) => {
                  setAddress(e.target.value);
                  setShowAddressSug(true);
                }}
                placeholder="Số nhà, đường, quận/huyện..."
                className="flex-1 min-h-[44px] px-3.5 text-sm app-input scroll-mt-16"
              />
              <button
                type="button"
                onClick={() => {
                  onSpeakAction('Đang mở bản đồ OpenStreetMap chỉ đường');
                  setShowOrderMapModal(true);
                }}
                title="Mở bản đồ OpenStreetMap chỉ đường & chọn vị trí"
                className="btn-glass-secondary min-h-[44px] px-3.5 flex items-center gap-1.5 text-xs font-bold whitespace-nowrap cursor-pointer"
              >
                <Icon3D name="address" size={28} />
                <span>Maps</span>
              </button>
            </div>
            {showAddressSug && uniqueAddresses.length > 0 && (
              <div className="w-full mt-1.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-lg overflow-hidden divide-y divide-slate-100 dark:divide-slate-800">
                {uniqueAddresses.slice(0, 4).map((addr) => (
                  <button
                    key={addr}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setAddress(addr);
                      setShowAddressSug(false);
                    }}
                    className="w-full px-3.5 py-2.5 text-left text-xs hover:bg-violet-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    {addr}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold">Tên máy & Hình ảnh máy</label>
              <select
                aria-label="Chọn nhanh máy từ Kho"
                value=""
                onChange={(e) => {
                  const val = e.target.value;
                  const foundInv = inventory.find((i) => i.id === val);
                  if (foundInv) {
                    setProductName(foundInv.name);
                    setTotalPriceStr(formatMoneyInput(foundInv.price));
                    if (foundInv.imageUrl) setProductImage(foundInv.imageUrl);
                    const condWarranty = foundInv.condition?.match(
                      /bảo hành\s+([^,.;]+)/i
                    )?.[1];
                    if (condWarranty) {
                      setWarranty(condWarranty.trim());
                    }
                  }
                }}
                className="text-xs px-3 py-1.5 app-input cursor-pointer"
              >
                <option value="">
                  {inventory.length > 0
                    ? `-- Chọn nhanh từ Kho (${inventory.length}) --`
                    : '-- Kho chưa có máy (thêm ở tab Kho) --'}
                </option>
                {inventory.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name} ({formatVND(i.price)})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex gap-2 items-center">
              <input
                ref={(el) => {
                  fieldRefs.current.productName = el;
                }}
                type="text"
                value={productName}
                onChange={(e) => {
                  setProductName(e.target.value);
                  setBypassedValidation(false);
                }}
                placeholder="VD: Máy chặt da, Máy gò mũi giày..."
                className={`flex-1 min-h-[44px] px-3.5 text-sm app-input ${
                  fieldIssues.productName ? 'input-error-shake' : ''
                }`}
              />
              <label className="btn-glass-secondary min-h-[44px] px-3.5 flex items-center gap-1.5 text-xs font-bold cursor-pointer whitespace-nowrap">
                <Icon3D name="camera" size={28} />
                <span>{productImage ? 'Đổi ảnh' : 'Ảnh máy'}</span>
                <input type="file" accept="image/*" onChange={handleProductImageUpload} className="hidden" />
              </label>
            </div>
            {renderFieldErrorBubble('productName')}
            {productImage && (
              <div className="flex items-center gap-3 pt-1">
                <img
                  src={productImage}
                  alt="Ảnh máy đơn hàng"
                  className="w-16 h-20 rounded-xl object-cover border border-white/70 shadow-sm"
                  referrerPolicy="no-referrer"
                />
                <span className="text-xs app-text-muted">Ảnh sẽ tự động gắn vào Phiếu bán hàng khi in.</span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
            <div className="space-y-1.5">
              <label className="text-xs font-bold">Giá bán máy (₫)</label>
              <input
                ref={(el) => {
                  fieldRefs.current.totalPrice = el;
                }}
                type="text"
                inputMode="numeric"
                value={totalPriceStr}
                onChange={(e) => {
                  setTotalPriceStr(formatMoneyInput(e.target.value));
                  setBypassedValidation(false);
                  if (fieldIssues.totalPrice) {
                    setFieldIssues((prev) => ({ ...prev, totalPrice: undefined }));
                  }
                }}
                onBlur={() => runDeferredValidation(true)}
                placeholder="5.000.000"
                className={`w-full min-h-[44px] px-3.5 text-sm font-mono font-bold tabular-nums app-input scroll-mt-16 ${
                  fieldIssues.totalPrice ? 'input-error-shake' : ''
                }`}
              />
              {totalPrice > 0 && (
                <p className="text-xs font-mono font-bold text-purple-700 dark:text-purple-300">
                  = {formatVND(totalPrice)}
                </p>
              )}
              {renderFieldErrorBubble('totalPrice')}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold">Tiền khách cọc (₫)</label>
              <input
                ref={(el) => {
                  fieldRefs.current.depositAmount = el;
                }}
                type="text"
                inputMode="numeric"
                value={depositStr}
                onChange={(e) => {
                  const formatted = formatMoneyInput(e.target.value);
                  setDepositStr(formatted);
                  setBypassedValidation(false);
                  pendingSubmitAfterTransferAckRef.current = false;
                  if (fieldIssues.depositAmount) {
                    setFieldIssues((prev) => ({ ...prev, depositAmount: undefined }));
                  }
                  if (transferMismatch?.field === 'deposit') {
                    setTransferMismatch(null);
                  }
                  if (paymentDeposit) {
                    setPaymentDeposit({
                      ...paymentDeposit,
                      amount: parseMoneyInput(formatted),
                    });
                  }
                }}
                onBlur={() => runDeferredValidation(true)}
                placeholder="500.000"
                className={`w-full min-h-[44px] px-3.5 text-sm font-mono font-bold tabular-nums app-input scroll-mt-16 ${
                  fieldIssues.depositAmount ? 'input-error-shake' : ''
                }`}
              />
              {depositAmount > 0 && (
                <p className="text-xs font-mono app-text-muted">= {formatVND(depositAmount)}</p>
              )}
              {renderFieldErrorBubble('depositAmount')}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold">Phí vận chuyển (₫)</label>
              <input
                type="text"
                inputMode="numeric"
                value={shippingStr}
                onChange={(e) => {
                  setShippingStr(formatMoneyInput(e.target.value));
                  setBypassedValidation(false);
                }}
                onBlur={() => runDeferredValidation(true)}
                placeholder="30.000"
                className="w-full min-h-[44px] px-3.5 text-sm font-mono font-bold tabular-nums app-input scroll-mt-16"
              />
              {shippingFee > 0 && (
                <p className="text-xs font-mono app-text-muted">= {formatVND(shippingFee)}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-bold">Thanh toán còn lại (₫)</label>
                {isRemainingManuallyEdited && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsRemainingManuallyEdited(false);
                      setBypassedValidation(false);
                      const nextAuto = computeOrderRemaining(totalPrice, shippingFee, depositAmount);
                      setRemainingStr(nextAuto > 0 ? formatMoneyInput(nextAuto) : totalPrice > 0 ? '0' : '');
                      setPaymentRemaining((prev) => (prev ? { ...prev, amount: nextAuto } : prev));
                      setFieldIssues((prev) => ({ ...prev, paymentSplit: undefined }));
                    }}
                    className="text-[11px] font-extrabold text-violet-700 dark:text-violet-300 underline cursor-pointer"
                  >
                    Tự tính lại
                  </button>
                )}
              </div>
              <input
                ref={(el) => {
                  fieldRefs.current.remainingAmount = el;
                }}
                type="text"
                inputMode="numeric"
                value={remainingStr}
                onChange={(e) => {
                  const formatted = formatMoneyInput(e.target.value);
                  setIsRemainingManuallyEdited(true);
                  setRemainingStr(formatted);
                  setBypassedValidation(false);
                  pendingSubmitAfterTransferAckRef.current = false;
                  if (fieldIssues.paymentSplit) {
                    setFieldIssues((prev) => ({ ...prev, paymentSplit: undefined }));
                  }
                  if (transferMismatch?.field === 'remaining') {
                    setTransferMismatch(null);
                  }
                  if (paymentRemaining) {
                    setPaymentRemaining({
                      ...paymentRemaining,
                      amount: parseMoneyInput(formatted),
                    });
                  }
                }}
                onBlur={() => runDeferredValidation(true)}
                placeholder={autoRemainingAmount > 0 ? formatMoneyInput(autoRemainingAmount) : '0'}
                className={`w-full min-h-[44px] px-3.5 text-sm font-mono font-bold tabular-nums app-input scroll-mt-16 ${
                  fieldIssues.paymentSplit ? 'input-error-shake' : ''
                }`}
              />
              {remainingAmount > 0 && (
                <p className="text-xs font-mono app-text-muted">
                  = {formatVND(remainingAmount)}{isRemainingManuallyEdited ? ' (đã sửa tay)' : ' (tự tính)'}
                </p>
              )}
            </div>
          </div>

          {transferMismatch && (
            <div className="p-3 rounded-2xl bg-amber-500/20 border border-amber-400/80 text-amber-950 dark:text-amber-100 text-xs font-extrabold space-y-2 shadow-lg">
              <p>⚠️ {transferMismatch.message}</p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    pendingSubmitAfterTransferAckRef.current = false;
                    focusField(
                      transferMismatch.field === 'deposit' ? 'depositAmount' : 'remainingAmount'
                    );
                  }}
                  className="btn-glass-secondary px-3 py-1.5 text-xs font-extrabold cursor-pointer"
                >
                  Sửa lại
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const key = buildTransferPairKey(
                      transferMismatch.enteredAmount,
                      transferMismatch.notifAmount,
                      transferMismatch.field
                    );
                    setAcknowledgedTransferPairs((prev) =>
                      prev.includes(key) ? prev : [...prev, key]
                    );
                    setTransferMismatch(null);
                    if (pendingSubmitAfterTransferAckRef.current) {
                      pendingSubmitAfterTransferAckRef.current = false;
                      const currentIssues = collectSubmitIssues();
                      if (!currentIssues.depositAmount) {
                        executeOrderSave();
                      }
                    }
                  }}
                  className="btn-glass-3d px-3 py-1.5 text-xs font-extrabold cursor-pointer"
                >
                  Giữ nguyên - Tôi biết rồi
                </button>
              </div>
            </div>
          )}

          {/* 2 Ô Hình thức nhận cọc & Thanh toán còn lại */}
          <div
            ref={(el) => {
              fieldRefs.current.paymentSplit = el;
            }}
            className={`space-y-4 rounded-2xl ${
              fieldIssues.paymentSplit ? 'p-2 border border-red-400/80 input-error-shake' : ''
            }`}
          >
            <div className="space-y-1.5">
              <label className="text-xs font-bold block">Hình thức nhận cọc</label>
              <button
                type="button"
                onClick={() => setActivePaymentSheet('deposit')}
                className="w-full app-card-muted min-h-[54px] px-3.5 py-2.5 text-left flex items-center justify-between gap-2.5 cursor-pointer hover:bg-white/45 transition-all duration-300 active:scale-[0.99]"
              >
                {!paymentDeposit ? (
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon3D name="cash" size={28} />
                    <span className="text-sm font-bold app-text-muted truncate">
                      Bấm để chọn Tiền mặt / Chuyển khoản & số tiền cọc
                    </span>
                  </div>
                ) : paymentDeposit.method === 'cash' ? (
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon3D name="cash" size={28} />
                    <span className="text-sm font-extrabold truncate">
                      Tiền mặt - {formatVND(paymentDeposit.amount).replace('₫', 'đ')}
                    </span>
                  </div>
                ) : (
                  <div className="flex items-center gap-2.5 min-w-0">
                    <BankLogoBadge
                      logo={paymentDeposit.bankLogo}
                      name={paymentDeposit.bankName || 'Bank'}
                      code={paymentDeposit.bankCode}
                      size="sm"
                    />
                    <span className="text-xs sm:text-sm font-extrabold truncate">
                      Chuyển khoản - {formatVND(paymentDeposit.amount).replace('₫', 'đ')} -{' '}
                      {paymentDeposit.bankName} - {paymentDeposit.accountNumber} -{' '}
                      {paymentDeposit.accountName}
                    </span>
                  </div>
                )}
                <span className="text-xs font-extrabold text-purple-700 dark:text-purple-300 shrink-0">
                  {paymentDeposit ? 'Sửa' : 'Chọn'}
                </span>
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold block">Thanh toán còn lại</label>
              <button
                type="button"
                onClick={() => setActivePaymentSheet('remaining')}
                className="w-full app-card-muted min-h-[54px] px-3.5 py-2.5 text-left flex items-center justify-between gap-2.5 cursor-pointer hover:bg-white/45 transition-all duration-300 active:scale-[0.99]"
              >
                {!paymentRemaining ? (
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon3D name="transfer" size={28} />
                    <span className="text-sm font-bold app-text-muted truncate">
                      Bấm để chọn Tiền mặt / Chuyển khoản & số tiền còn lại
                    </span>
                  </div>
                ) : paymentRemaining.method === 'cash' ? (
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon3D name="cash" size={28} />
                    <span className="text-sm font-extrabold truncate">
                      Tiền mặt - {formatVND(paymentRemaining.amount).replace('₫', 'đ')}
                    </span>
                  </div>
                ) : (
                  <div className="flex items-center gap-2.5 min-w-0">
                    <BankLogoBadge
                      logo={paymentRemaining.bankLogo}
                      name={paymentRemaining.bankName || 'Bank'}
                      code={paymentRemaining.bankCode}
                      size="sm"
                    />
                    <span className="text-xs sm:text-sm font-extrabold truncate">
                      Chuyển khoản - {formatVND(paymentRemaining.amount).replace('₫', 'đ')} -{' '}
                      {paymentRemaining.bankName} - {paymentRemaining.accountNumber} -{' '}
                      {paymentRemaining.accountName}
                    </span>
                  </div>
                )}
                <span className="text-xs font-extrabold text-purple-700 dark:text-purple-300 shrink-0">
                  {paymentRemaining ? 'Sửa' : 'Chọn'}
                </span>
              </button>
            </div>

            {renderFieldErrorBubble('paymentSplit')}

            <div className="space-y-1.5">
              <label className="text-xs font-bold">Ngày giao máy</label>
              <input
                ref={(el) => {
                  fieldRefs.current.deliveryDate = el;
                }}
                type="date"
                value={deliveryDate}
                onChange={(e) => {
                  setDeliveryDate(e.target.value);
                  setBypassedValidation(false);
                }}
                className={`w-full min-h-[44px] px-3 text-xs font-mono font-bold app-input ${
                  fieldIssues.deliveryDate ? 'input-error-shake' : ''
                }`}
              />
              {renderFieldErrorBubble('deliveryDate')}
            </div>
          </div>

          <div className="app-card-muted p-4 flex items-center justify-between">
            <span className="text-sm font-bold">Số tiền khách còn phải thanh toán:</span>
            <span className="text-xl font-extrabold font-mono tabular-nums text-purple-700 dark:text-purple-300">
              {formatVND(paymentRemaining ? paymentRemaining.amount : remainingAmount)}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-bold">
                Bảo hành (tự lưu &amp; đồng bộ Google Lịch)
              </label>
              <input
                type="text"
                value={warranty}
                onChange={(e) => setWarranty(e.target.value)}
                placeholder="VD: 12 tháng, 6 tháng, hoặc 08/12/2027"
                className="w-full min-h-[42px] px-3.5 text-sm app-input"
              />
              <p className="text-[11px] app-text-muted leading-snug">
                Khi lưu đơn có điền bảo hành, ứng dụng tự tạo nhắc cả ngày giao máy &amp; ngày bảo hành lên Google Lịch.
              </p>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-bold">Ghi chú thêm</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Tình trạng máy, phụ kiện kèm theo..."
                className="w-full min-h-[42px] px-3.5 text-sm app-input"
              />
            </div>
          </div>

          <button
            type="submit"
            className="btn-glass-3d w-full min-h-[50px] px-5 text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
          >
            <Icon3D name="save" size={28} />
            <span>{editingOrderId ? 'Cập nhật đơn hàng' : 'Lưu đơn & Đọc lại đơn'}</span>
          </button>
        </form>

        {/* Order History Column */}
        <div className="app-card p-5 space-y-4">
          <div className="flex items-center gap-3">
            <Icon3D name="orders" size={36} />
            <div>
              <h3 className="text-base font-extrabold">Đơn đã lưu ({orders.length})</h3>
              {orders.length > 0 && (
                <p className="text-[11px] app-text-muted font-medium">
                  Bấm giữ vào đơn để hiện nút sửa hoặc xóa
                </p>
              )}
            </div>
          </div>

          {orders.length === 0 ? (
            <p className="text-xs app-text-muted py-6 text-center">
              Chưa có đơn hàng nào được lưu.
            </p>
          ) : (
            <div className="space-y-3 max-h-[700px] overflow-y-auto pr-1">
              {orders.map((order) => {
                const isPressing = pressingOrderId === order.id;
                const isBubbleOpen = bubbleAnchor?.order.id === order.id;
                return (
                  <div
                    key={order.id}
                    {...getCardHandlers(order)}
                    className={`app-card-muted p-3.5 space-y-2 touch-callout-none transition-all duration-200 cursor-pointer ${
                      isPressing
                        ? 'scale-[0.98] ring-2 ring-purple-400/70'
                        : isBubbleOpen
                          ? 'ring-2 ring-purple-500/85 shadow-lg'
                          : ''
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs app-text-muted">
                      <span className="font-mono font-bold">#{order.orderCode}</span>
                      <span>
                        {order.deliveryDate ||
                          new Date(order.createdAt).toLocaleDateString('vi-VN')}
                      </span>
                    </div>
                    <p className="font-bold text-sm">{order.customerName}</p>
                    <p className="text-xs app-text-muted truncate">{order.productName}</p>
                    <div className="flex items-center justify-between pt-1">
                      <span className="text-sm font-extrabold font-mono tabular-nums text-purple-700 dark:text-purple-300">
                        {formatVND(order.totalPrice)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onPreviewOrder(order)}
                        className="btn-glass-3d min-h-[38px] px-3.5 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Icon3D name="print" size={28} />
                        <span>In phiếu</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Floating Long-Press Action Bubble (Sửa / Xóa đơn) */}
      <OrderActionBubble
        anchor={bubbleAnchor}
        theme={settings.theme}
        onClose={closeBubble}
        onEdit={startEditingOrder}
        onDelete={(ord) => {
          if (editingOrderId === ord.id) {
            setEditingOrderId(null);
            setEditingOrderCode(null);
            setPrefillNotice('');
          }
          onDeleteOrder?.(ord.id);
        }}
      />

      {/* Liquid Glass Bottom Sheet cho 2 ô Hình thức thanh toán */}
      <PaymentMethodBottomSheet
        isOpen={activePaymentSheet !== null}
        fieldType={activePaymentSheet || 'deposit'}
        initialValue={activePaymentSheet === 'deposit' ? paymentDeposit : paymentRemaining}
        suggestedAmount={activePaymentSheet === 'deposit' ? depositAmount : remainingAmount}
        savedBank={savedBank}
        onClose={() => setActivePaymentSheet(null)}
        onSave={(detail) => {
          setBypassedValidation(false);
          if (activePaymentSheet === 'deposit') {
            setPaymentDeposit(detail);
            setDepositMethod(detail.method);
            setDepositStr(formatMoneyInput(detail.amount));
          } else {
            setPaymentRemaining(detail);
            setRemainingMethod(detail.method);
            const expectedAuto = computeOrderRemaining(
              totalPrice,
              shippingFee,
              paymentDeposit ? paymentDeposit.amount : depositAmount
            );
            if (detail.amount !== expectedAuto) {
              setIsRemainingManuallyEdited(true);
              setRemainingStr(detail.amount > 0 ? formatMoneyInput(detail.amount) : '0');
            } else {
              setIsRemainingManuallyEdited(false);
              setRemainingStr(expectedAuto > 0 ? formatMoneyInput(expectedAuto) : totalPrice > 0 ? '0' : '');
            }
          }

          if (detail.method === 'transfer' && detail.accountNumber) {
            setSelectedBankId((detail.bankCode || 'vcb').toLowerCase());
            setBankAccountNumber(detail.accountNumber);
            setBankAccountOwner(detail.accountName || OWNER_IDENTITY.accountOwner);
            onSaveBankAccount({
              bankId: (detail.bankCode || 'vcb').toLowerCase(),
              bankName: detail.bankName || '',
              accountNumber: detail.accountNumber,
              accountOwner: detail.accountName || OWNER_IDENTITY.accountOwner,
            });
          }

          onSpeakAction(
            detail.method === 'cash'
              ? `Đã chọn tiền mặt ${formatVND(detail.amount)}`
              : `Đã chọn chuyển khoản ${detail.bankName} ${formatVND(detail.amount)}`
          );
        }}
      />

      {/* Interactive OpenStreetMap + Leaflet Directions Modal */}
      <OsmMapModal
        isOpen={showOrderMapModal}
        destinationAddress={address || settings.shopAddress || OWNER_IDENTITY.shopAddress}
        destinationLabel={customerName.trim() || 'Điểm giao máy'}
        customerPhone={phone.trim() || undefined}
        shopAddress={settings.shopAddress || OWNER_IDENTITY.shopAddress}
        shopLat={settings.shopLat}
        shopLon={settings.shopLon}
        shopAddressConfigured={Boolean(settings.shopAddressConfigured)}
        onOpenShopSettings={onOpenShopSettings}
        onClose={() => setShowOrderMapModal(false)}
        onSelectAddress={(pickedAddress) => setAddress(pickedAddress)}
        onSpeakAction={onSpeakAction}
      />

      {/* Contact Picker Modal (fallback or multi-select when Contacts.getContacts is used) */}
      {contactPickerOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-md flex items-center justify-center p-4">
          <div className="app-card max-w-md w-full p-5 space-y-3 max-h-[82vh] flex flex-col">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold">📒 Chọn khách từ Danh bạ</h3>
              <button
                type="button"
                onClick={() => setContactPickerOpen(false)}
                className="btn-glass-secondary px-3 py-1.5 text-xs font-bold cursor-pointer"
              >
                Đóng
              </button>
            </div>
            <input
              type="text"
              value={contactSearch}
              onChange={(e) => setContactSearch(e.target.value)}
              placeholder="Tìm tên hoặc số điện thoại..."
              className="app-input w-full min-h-[40px] px-3 text-xs"
            />
            {contactError && (
              <p className="text-xs font-bold text-rose-600">{contactError}</p>
            )}
            <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
              {loadingContacts ? (
                <p className="text-xs app-text-muted text-center py-4">Đang đọc danh bạ...</p>
              ) : (
                deviceContacts
                  .filter((c) => {
                    const q = stripAccentsLower(contactSearch);
                    if (!q) return true;
                    return (
                      stripAccentsLower(c.name).includes(q) ||
                      c.phone.toLowerCase().includes(q)
                    );
                  })
                  .slice(0, 60)
                  .map((c, idx) => (
                    <button
                      key={`${c.phone}-${idx}`}
                      type="button"
                      onClick={() => applyPickedContact(c.name, c.phone)}
                      className="w-full app-card-muted p-2.5 flex items-center justify-between gap-2 text-left hover:bg-white/60 cursor-pointer"
                    >
                      <span className="text-xs font-extrabold truncate">{c.name}</span>
                      <span className="text-xs font-mono app-text-muted shrink-0">
                        {normalizeVNPhoneInput(c.phone)}
                      </span>
                    </button>
                  ))
              )}
              {!loadingContacts && deviceContacts.length === 0 && (
                <p className="text-xs app-text-muted text-center py-4">
                  Chưa tìm thấy liên hệ có số điện thoại.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
