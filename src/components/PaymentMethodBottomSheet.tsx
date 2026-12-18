import React, { useEffect, useMemo, useState } from 'react';
import { fetchVietnameseBanks, VIETNAMESE_BANKS, VietnameseBank } from '../data/banks';
import { BankAccountSaved, PaymentDetail, PaymentMethod } from '../types/app';
import { formatMoneyInput, formatVND, parseMoneyInput } from '../utils/format';
import { Icon3D } from './Icon3D';

interface PaymentMethodBottomSheetProps {
  isOpen: boolean;
  fieldType: 'deposit' | 'remaining' | 'shipping';
  initialStep?: SheetStep;
  initialValue?: PaymentDetail;
  suggestedAmount: number;
  savedBank: BankAccountSaved;
  onClose: () => void;
  onSave: (detail: PaymentDetail) => void;
}

type SheetStep = 'method_and_amount' | 'bank_list' | 'bank_account';

function formatBankAccountInput(raw: string): string {
  const digits = raw.replace(/[^\d]/g, '');
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ');
}

function normalizeSearch(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export const BankLogoBadge: React.FC<{
  logo?: string;
  name: string;
  code?: string;
  color?: string;
  size?: 'sm' | 'md';
}> = ({ logo, name, code, color = '#1d4ed8', size = 'md' }) => {
  const [failed, setFailed] = useState(false);
  const dim = size === 'sm' ? 'w-8 h-8' : 'w-11 h-11';

  useEffect(() => {
    setFailed(false);
  }, [logo]);

  return (
    <div
      className={`${dim} rounded-full bg-white flex items-center justify-center shrink-0 overflow-hidden border border-white/90`}
      style={{
        boxShadow:
          '0 6px 14px rgba(15, 23, 42, 0.16), inset 0 2px 3px rgba(255, 255, 255, 0.95)',
      }}
    >
      {logo && !failed ? (
        <img
          src={logo}
          alt={name}
          onError={() => setFailed(true)}
          className="w-full h-full object-contain p-1"
          referrerPolicy="no-referrer"
        />
      ) : (
        <span
          className="w-full h-full flex items-center justify-center text-[10px] font-extrabold text-white"
          style={{ backgroundColor: color }}
        >
          {code || name.slice(0, 3).toUpperCase()}
        </span>
      )}
    </div>
  );
};

export const PaymentMethodBottomSheet: React.FC<PaymentMethodBottomSheetProps> = ({
  isOpen,
  fieldType,
  initialStep = 'method_and_amount',
  initialValue,
  suggestedAmount,
  savedBank,
  onClose,
  onSave,
}) => {
  const [step, setStep] = useState<SheetStep>(initialStep);
  const [selectedMethod, setSelectedMethod] = useState<PaymentMethod | null>(null);
  const [amountStr, setAmountStr] = useState('');
  const [banks, setBanks] = useState<VietnameseBank[]>(VIETNAMESE_BANKS);
  const [banksLoading, setBanksLoading] = useState(false);
  const [bankSearch, setBankSearch] = useState('');
  const [selectedBank, setSelectedBank] = useState<VietnameseBank | null>(null);
  const [accountNumberStr, setAccountNumberStr] = useState('');
  const [accountName, setAccountName] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setStep(initialStep);
    setErrorMsg('');
    setBankSearch('');

    const initMethod =
      initialStep === 'bank_list' || initialStep === 'bank_account'
        ? 'transfer'
        : initialValue?.method ?? null;
    setSelectedMethod(initMethod);

    const initAmt =
      initialValue?.amount && initialValue.amount > 0
        ? initialValue.amount
        : suggestedAmount > 0
          ? suggestedAmount
          : 0;
    setAmountStr(initAmt > 0 ? formatMoneyInput(initAmt) : '');

    if (initialValue?.method === 'transfer' && initialValue.bankName) {
      const matched =
        banks.find(
          (b) =>
            b.code.toLowerCase() === (initialValue.bankCode || '').toLowerCase() ||
            b.shortName.toLowerCase() === initialValue.bankName?.toLowerCase()
        ) || {
          id: initialValue.bankCode?.toLowerCase() || 'bank',
          shortName: initialValue.bankName,
          fullName: initialValue.bankName,
          bin: '',
          color: '#1d4ed8',
          textColor: '#ffffff',
          code: initialValue.bankCode || 'BANK',
          logo: initialValue.bankLogo || '',
        };
      setSelectedBank(matched);
      setAccountNumberStr(formatBankAccountInput(initialValue.accountNumber || ''));
      setAccountName((initialValue.accountName || savedBank.accountOwner || 'TRAN VI LUONG').toUpperCase());
    } else {
      setSelectedBank(null);
      setAccountNumberStr(formatBankAccountInput(savedBank.accountNumber || ''));
      setAccountName((savedBank.accountOwner || 'TRAN VI LUONG').toUpperCase());
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setBanksLoading(true);
    fetchVietnameseBanks()
      .then((list) => {
        if (active && list.length > 0) setBanks(list);
      })
      .finally(() => {
        if (active) setBanksLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen]);

  const filteredBanks = useMemo(() => {
    const q = normalizeSearch(bankSearch);
    if (!q) return banks;
    return banks.filter(
      (b) =>
        normalizeSearch(b.shortName).includes(q) ||
        normalizeSearch(b.fullName).includes(q) ||
        normalizeSearch(b.code).includes(q) ||
        b.bin.includes(q)
    );
  }, [banks, bankSearch]);

  if (!isOpen) return null;

  const parsedAmount = parseMoneyInput(amountStr);
  const cleanAccountDigits = accountNumberStr.replace(/[^\d]/g, '');
  const isStep3Valid =
    cleanAccountDigits.length > 0 && accountName.trim().length > 0;

  const title =
    fieldType === 'deposit'
      ? 'Hình thức nhận cọc'
      : fieldType === 'shipping'
        ? 'Hình thức thanh toán phí vận chuyển'
        : 'Hình thức thanh toán còn lại';
  const amountLabel =
    fieldType === 'deposit'
      ? 'Số tiền cọc (VNĐ)'
      : fieldType === 'shipping'
        ? 'Phí vận chuyển (VNĐ)'
        : 'Số tiền còn lại (VNĐ)';

  const handleChooseRadio = (method: PaymentMethod) => {
    setSelectedMethod(method);
    setErrorMsg('');
  };

  const handleStep1BConfirm = () => {
    if (!selectedMethod) {
      setErrorMsg('Vui lòng chọn Tiền mặt hoặc Chuyển khoản.');
      return;
    }
    if (parsedAmount <= 0) {
      setErrorMsg('Bắt buộc nhập Số tiền lớn hơn 0 đ mới có thể tiếp tục.');
      return;
    }
    setErrorMsg('');
    if (selectedMethod === 'cash') {
      onSave({
        method: 'cash',
        amount: parsedAmount,
      });
      onClose();
    } else {
      setStep('bank_list');
    }
  };

  const handleSelectBank = (bank: VietnameseBank) => {
    setSelectedBank(bank);
    setErrorMsg('');
    setStep('bank_account');
  };

  const handleSaveTransfer = () => {
    if (!isStep3Valid || !selectedBank) {
      setErrorMsg('Vui lòng nhập đầy đủ Số tài khoản và Tên chủ tài khoản.');
      return;
    }
    onSave({
      method: 'transfer',
      amount: Math.max(0, parsedAmount),
      bankName: selectedBank.shortName,
      bankCode: selectedBank.code,
      bankLogo: selectedBank.logo,
      accountNumber: cleanAccountDigits,
      accountName: accountName.trim().toUpperCase(),
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="app-card w-full sm:max-w-lg rounded-t-[28px] sm:rounded-[28px] p-5 sm:p-6 space-y-4 max-h-[88vh] flex flex-col shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Bottom Sheet Drag Pill & Header */}
        <div className="space-y-2 shrink-0">
          <div className="w-12 h-1.5 rounded-full bg-white/70 mx-auto sm:hidden" />
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Icon3D
                name={
                  step === 'bank_list'
                    ? 'bank'
                    : step === 'bank_account'
                      ? 'transfer'
                      : selectedMethod === 'transfer'
                        ? 'transfer'
                        : 'cash'
                }
                size={36}
              />
              <div>
                <h3 className="text-base font-extrabold leading-tight">{title}</h3>
                <p className="text-[11px] app-text-muted">
                  {step === 'method_and_amount'
                    ? 'Bước 1: Chọn hình thức & nhập số tiền'
                    : step === 'bank_list'
                      ? `Bước 2: Chọn ngân hàng (${filteredBanks.length} ngân hàng)`
                      : 'Bước 3: Nhập Số tài khoản & Tên chủ TK'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold cursor-pointer"
            >
              Đóng
            </button>
          </div>
        </div>

        {/* STEP 1 + STEP 1B: 3D Radio Selection + Amount Input */}
        {step === 'method_and_amount' && (
          <div className="space-y-4 overflow-y-auto pr-0.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {(
                [
                  { id: 'cash' as PaymentMethod, label: 'Tiền mặt', icon: 'cash' as const },
                  { id: 'transfer' as PaymentMethod, label: 'Chuyển khoản', icon: 'transfer' as const },
                ] as const
              ).map((opt) => {
                const active = selectedMethod === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => handleChooseRadio(opt.id)}
                    className={`p-3.5 rounded-2xl border text-left flex items-center gap-3 cursor-pointer transition-all duration-300 active:scale-[0.97] ${
                      active
                        ? 'bg-gradient-to-r from-blue-500/20 via-purple-500/20 to-pink-500/15 border-white ring-2 ring-purple-400/50 shadow-lg'
                        : 'app-card-muted'
                    }`}
                  >
                    {/* 3D Radio Circle */}
                    <span
                      className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 transition-all duration-300"
                      style={
                        active
                          ? {
                              background: 'linear-gradient(135deg, #3b82f6 0%, #8b5cf6 100%)',
                              border: '2px solid rgba(255,255,255,0.95)',
                              boxShadow: '0 4px 12px rgba(124,58,237,0.45)',
                            }
                          : {
                              background: 'rgba(255,255,255,0.3)',
                              border: '1.5px solid rgba(255,255,255,0.8)',
                            }
                      }
                    >
                      {active && (
                        <span
                          className="w-3 h-3 rounded-full"
                          style={{
                            background: 'radial-gradient(circle at 30% 30%, #ffffff 0%, #e0e7ff 100%)',
                            boxShadow: '0 1px 3px rgba(0,0,0,0.3)',
                          }}
                        />
                      )}
                    </span>
                    <Icon3D name={opt.icon} size={28} />
                    <span className="text-sm font-extrabold">{opt.label}</span>
                  </button>
                );
              })}
            </div>

            {/* STEP 1B: Amount Input appears as soon as either radio is selected */}
            {selectedMethod && (
              <div className="app-card-muted p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-extrabold">{amountLabel}</label>
                  {parsedAmount > 0 && (
                    <span className="text-xs font-mono font-extrabold text-purple-700 dark:text-purple-300">
                      {formatVND(parsedAmount)}
                    </span>
                  )}
                </div>

                <div className="relative flex items-center gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    autoFocus
                    value={amountStr}
                    onChange={(e) => {
                      setAmountStr(formatMoneyInput(e.target.value));
                      if (errorMsg) setErrorMsg('');
                    }}
                    placeholder="Nhập số tiền, VD: 5000000"
                    className="flex-1 min-h-[48px] pl-4 pr-20 text-base font-mono font-extrabold tabular-nums app-input"
                  />
                  {amountStr && (
                    <button
                      type="button"
                      onClick={() => setAmountStr('')}
                      aria-label="Xóa nhanh số tiền"
                      className="btn-glass-secondary min-h-[38px] px-3 text-xs font-bold cursor-pointer shrink-0"
                    >
                      Xóa
                    </button>
                  )}
                </div>

                {errorMsg && (
                  <p className="text-xs font-bold text-red-600 dark:text-red-300">{errorMsg}</p>
                )}

                <div className="flex items-center justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={onClose}
                    className="btn-glass-secondary min-h-[44px] px-4 text-xs font-bold cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    onClick={handleStep1BConfirm}
                    className={`btn-glass-3d min-h-[44px] px-6 text-sm font-extrabold cursor-pointer ${
                      parsedAmount <= 0 ? 'opacity-55' : ''
                    }`}
                  >
                    {selectedMethod === 'cash' ? 'Lưu' : 'Tiếp tục →'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* STEP 2: Full Vietnamese Bank Selector (VietQR API + Fallback) */}
        {step === 'bank_list' && (
          <div className="flex flex-col gap-3 min-h-0 flex-1">
            <div className="flex items-center justify-between text-xs app-card-muted px-3.5 py-2 shrink-0">
              <span className="font-bold">Số tiền chuyển khoản:</span>
              <span className="font-mono font-extrabold text-purple-700 dark:text-purple-300 whitespace-nowrap">
                {parsedAmount > 0 ? formatVND(parsedAmount) : 'Chưa nhập (nhập ở bước sau hoặc trên đơn)'}
              </span>
            </div>

            <div className="relative flex items-center gap-2 shrink-0">
              <input
                type="text"
                autoFocus
                value={bankSearch}
                onChange={(e) => setBankSearch(e.target.value)}
                placeholder="Tìm kiếm ngân hàng (VD: Vietcom, MB, ACB...)"
                className="flex-1 min-h-[44px] px-4 text-sm app-input"
              />
              {bankSearch && (
                <button
                  type="button"
                  onClick={() => setBankSearch('')}
                  className="btn-glass-secondary min-h-[40px] px-3 text-xs font-bold cursor-pointer"
                >
                  Xóa
                </button>
              )}
            </div>

            <div className="flex-1 min-h-[220px] max-h-[46vh] overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-2 pr-1">
              {banksLoading && banks.length === 0 ? (
                <p className="col-span-full text-xs app-text-muted text-center py-6">
                  Đang tải danh sách ngân hàng VietQR...
                </p>
              ) : filteredBanks.length === 0 ? (
                <p className="col-span-full text-xs app-text-muted text-center py-6">
                  Không tìm thấy ngân hàng phù hợp với "{bankSearch}".
                </p>
              ) : (
                filteredBanks.map((bank) => {
                  const isActive = selectedBank?.id === bank.id;
                  return (
                    <button
                      key={`${bank.id}-${bank.code}`}
                      type="button"
                      onClick={() => handleSelectBank(bank)}
                      className={`w-full p-2.5 rounded-2xl border text-left flex items-center gap-3 cursor-pointer transition-all duration-200 active:scale-[0.98] ${
                        isActive
                          ? 'bg-white border-purple-500 ring-2 ring-purple-400/50 shadow-md text-slate-900'
                          : 'bg-white/85 dark:bg-slate-800/80 border-white/80 hover:bg-white'
                      }`}
                    >
                      <BankLogoBadge
                        logo={bank.logo}
                        name={bank.shortName}
                        code={bank.code}
                        color={bank.color}
                        size="md"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-extrabold truncate text-slate-900 dark:text-white">
                          <span style={{ color: bank.color }}>{bank.shortName}</span>{' '}
                          <span className="text-[11px] font-bold text-slate-500">({bank.code})</span>
                        </p>
                        <p className="text-[11px] app-text-muted truncate">{bank.fullName}</p>
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            <div className="flex items-center justify-between gap-2 pt-1 shrink-0">
              <button
                type="button"
                onClick={() => {
                  if (initialStep === 'bank_list') {
                    onClose();
                  } else {
                    setStep('method_and_amount');
                  }
                }}
                className="btn-glass-secondary min-h-[42px] px-4 text-xs font-bold cursor-pointer"
              >
                {initialStep === 'bank_list' ? 'Đóng' : '← Quay lại'}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="btn-glass-secondary min-h-[42px] px-4 text-xs font-bold cursor-pointer"
              >
                Hủy
              </button>
            </div>
          </div>
        )}

        {/* STEP 3: Bank Account Number + Account Owner Name */}
        {step === 'bank_account' && selectedBank && (
          <div className="space-y-4 overflow-y-auto pr-0.5">
            <div className="app-card-muted p-3.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <BankLogoBadge
                  logo={selectedBank.logo}
                  name={selectedBank.shortName}
                  code={selectedBank.code}
                  color={selectedBank.color}
                  size="md"
                />
                <div className="min-w-0">
                  <p className="text-sm font-extrabold truncate">
                    {selectedBank.shortName} - {selectedBank.code}
                  </p>
                  <p className="text-xs font-mono font-bold text-purple-700 dark:text-purple-300">
                    Số tiền: {formatVND(parsedAmount)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setStep('bank_list')}
                className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold cursor-pointer shrink-0"
              >
                Đổi ngân hàng
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-extrabold">Số tài khoản</label>
              <input
                type="text"
                inputMode="numeric"
                autoFocus
                value={accountNumberStr}
                onChange={(e) => {
                  setAccountNumberStr(formatBankAccountInput(e.target.value));
                  if (errorMsg) setErrorMsg('');
                }}
                placeholder="VD: 0972 1987 36"
                className="w-full min-h-[46px] px-4 text-base font-mono font-bold app-input"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-extrabold">Tên chủ tài khoản</label>
              <input
                type="text"
                value={accountName}
                onChange={(e) => {
                  setAccountName(e.target.value.toUpperCase());
                  if (errorMsg) setErrorMsg('');
                }}
                placeholder="VD: TRAN VI LUONG"
                className="w-full min-h-[46px] px-4 text-base font-bold uppercase app-input"
              />
            </div>

            {errorMsg && (
              <div className="p-3 rounded-2xl bg-red-500/18 border border-red-400/50 text-xs font-bold text-red-700 dark:text-red-200">
                {errorMsg}
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="btn-glass-secondary min-h-[44px] px-5 text-xs font-bold cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleSaveTransfer}
                className={`btn-glass-3d min-h-[44px] px-6 text-sm font-extrabold cursor-pointer transition-opacity ${
                  isStep3Valid ? 'opacity-100' : 'opacity-50'
                }`}
              >
                Lưu
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
