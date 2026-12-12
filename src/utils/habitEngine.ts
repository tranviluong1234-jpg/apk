import { Customer, LearnedHabits, Order } from '../types/app';

const HABITS_STORAGE_KEY = 'vl_learned_habits';
const HABITS_CLEARED_KEY = 'vl_cleared_habit_keys';

export type HabitKey = 'topProduct' | 'topDeliveryHour' | 'commonDeposit' | 'topCustomer';

export function getClearedHabitKeys(): HabitKey[] {
  try {
    const raw = localStorage.getItem(HABITS_CLEARED_KEY);
    return raw ? (JSON.parse(raw) as HabitKey[]) : [];
  } catch {
    return [];
  }
}

export function clearSingleHabitKey(key: HabitKey): void {
  const existing = getClearedHabitKeys();
  if (!existing.includes(key)) {
    localStorage.setItem(HABITS_CLEARED_KEY, JSON.stringify([...existing, key]));
  }
  const current = loadLearnedHabits();
  if (current) {
    const next: LearnedHabits = { ...current, [key]: null, updatedAt: new Date().toISOString() };
    localStorage.setItem(HABITS_STORAGE_KEY, JSON.stringify(next));
  }
}

export function clearAllLearnedHabits(): void {
  const allKeys: HabitKey[] = ['topProduct', 'topDeliveryHour', 'commonDeposit', 'topCustomer'];
  localStorage.setItem(HABITS_CLEARED_KEY, JSON.stringify(allKeys));
  localStorage.removeItem(HABITS_STORAGE_KEY);
}

export function resetHabitLearningBlocklist(): void {
  localStorage.removeItem(HABITS_CLEARED_KEY);
}

export function loadLearnedHabits(): LearnedHabits | null {
  try {
    const raw = localStorage.getItem(HABITS_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as LearnedHabits) : null;
  } catch {
    return null;
  }
}

/**
 * Pure local habit learning from order & customer history (ZERO Gemini API Key needed).
 */
export function computeAndSaveHabits(
  orders: Order[],
  customers: Customer[]
): LearnedHabits {
  const cleared = new Set(getClearedHabitKeys());

  // 1. Most sold machine + typical price
  let topProduct: LearnedHabits['topProduct'] = null;
  if (!cleared.has('topProduct') && orders.length > 0) {
    const prodMap = new Map<string, { name: string; count: number; totalSum: number }>();
    for (const o of orders) {
      const name = o.productName?.trim();
      if (!name) continue;
      const key = name.toLowerCase();
      const prev = prodMap.get(key) || { name, count: 0, totalSum: 0 };
      prev.count += 1;
      prev.totalSum += o.totalPrice || 0;
      prodMap.set(key, prev);
    }
    const sorted = Array.from(prodMap.values()).sort((a, b) => b.count - a.count);
    if (sorted[0]) {
      const typicalPrice = sorted[0].totalSum > 0
        ? Math.round(sorted[0].totalSum / sorted[0].count)
        : 5000000;
      topProduct = {
        name: sorted[0].name,
        count: sorted[0].count,
        typicalPrice,
      };
    }
  }

  // 2. Preferred delivery hour (default 9h if orders were mostly created around morning/business hours)
  let topDeliveryHour: LearnedHabits['topDeliveryHour'] = null;
  if (!cleared.has('topDeliveryHour') && orders.length > 0) {
    const hourCounts = new Map<number, number>();
    for (const o of orders) {
      const d = new Date(o.createdAt);
      const h = Number.isNaN(d.getTime()) ? 9 : d.getHours();
      const bucket = h >= 6 && h <= 20 ? h : 9;
      hourCounts.set(bucket, (hourCounts.get(bucket) || 0) + 1);
    }
    const sortedHours = Array.from(hourCounts.entries()).sort((a, b) => b[1] - a[1]);
    if (sortedHours[0]) {
      topDeliveryHour = {
        hour: sortedHours[0][0],
        count: sortedHours[0][1],
      };
    }
  }

  // 3. Most common deposit amount (> 0)
  let commonDeposit: LearnedHabits['commonDeposit'] = null;
  if (!cleared.has('commonDeposit') && orders.length > 0) {
    const depCounts = new Map<number, number>();
    for (const o of orders) {
      if (o.depositAmount > 0) {
        depCounts.set(o.depositAmount, (depCounts.get(o.depositAmount) || 0) + 1);
      }
    }
    const sortedDep = Array.from(depCounts.entries()).sort((a, b) => b[1] - a[1]);
    if (sortedDep[0]) {
      commonDeposit = {
        amount: sortedDep[0][0],
        count: sortedDep[0][1],
      };
    }
  }

  // 4. Most frequent buyer
  let topCustomer: LearnedHabits['topCustomer'] = null;
  if (!cleared.has('topCustomer') && customers.length > 0) {
    const sortedCust = [...customers].sort(
      (a, b) => b.orderCount - a.orderCount || b.totalSpent - a.totalSpent
    );
    if (sortedCust[0]) {
      topCustomer = {
        name: sortedCust[0].name,
        phone: sortedCust[0].phone,
        orderCount: sortedCust[0].orderCount,
        totalSpent: sortedCust[0].totalSpent,
      };
    }
  }

  const snapshot: LearnedHabits = {
    topProduct,
    topDeliveryHour,
    commonDeposit,
    topCustomer,
    updatedAt: new Date().toISOString(),
  };

  try {
    localStorage.setItem(HABITS_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota issues
  }
  return snapshot;
}
