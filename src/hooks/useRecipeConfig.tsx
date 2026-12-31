import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  getRecipeConfig,
  hydrateRecipeConfig,
  saveRecipeConfig,
  subscribeRecipeConfig,
  type RecipeConfig,
  type RecipeInvestment,
  type RecurringRule,
} from '../config';
import {
  deleteRecurringRule,
  markRecurringRulesLogged,
  saveRecipe,
  toggleRecurringRuleActive,
  upsertRecurringRule,
} from '../api/client';

interface RecipeConfigContextValue {
  config: RecipeConfig;
  openingBalance: number;
  investments: RecipeInvestment[];
  recurringRules: RecurringRule[];
  setConfig: (next: RecipeConfig) => void;
  /** Atomically persist opening balance & initial investments to Supabase. */
  persistConfig: (next: RecipeConfig) => Promise<RecipeConfig>;
  updateOpeningBalance: (amount: number) => Promise<void>;
  updateInvestments: (investments: RecipeInvestment[]) => Promise<void>;
  updateRecurringRules: (rules: RecurringRule[]) => void;
  addRecurringRule: (rule: RecurringRule) => Promise<RecipeConfig>;
  editRecurringRule: (rule: RecurringRule) => Promise<RecipeConfig>;
  removeRecurringRule: (id: string) => Promise<RecipeConfig>;
  toggleRecurringRule: (id: string) => Promise<RecipeConfig>;
  markRulesLogged: (ids: string[], monthKey: string) => Promise<RecipeConfig>;
}

const RecipeConfigContext = createContext<RecipeConfigContextValue | null>(
  null
);

function useRecipeConfigStore(): RecipeConfig {
  return useSyncExternalStore(
    subscribeRecipeConfig,
    getRecipeConfig,
    getRecipeConfig
  );
}

export function RecipeConfigProvider({ children }: { children: ReactNode }) {
  const config = useRecipeConfigStore();

  const setConfig = useCallback((next: RecipeConfig) => {
    saveRecipeConfig(next);
  }, []);

  const persistConfig = useCallback(async (next: RecipeConfig) => {
    saveRecipeConfig(next);
    const saved = await saveRecipe(next);
    return hydrateRecipeConfig(saved);
  }, []);

  const updateOpeningBalance = useCallback(
    async (amount: number) => {
      const current = getRecipeConfig();
      await persistConfig({ ...current, openingBalance: amount });
    },
    [persistConfig]
  );

  const updateInvestments = useCallback(
    async (investments: RecipeInvestment[]) => {
      const current = getRecipeConfig();
      await persistConfig({ ...current, investments });
    },
    [persistConfig]
  );

  const updateRecurringRules = useCallback((rules: RecurringRule[]) => {
    const current = getRecipeConfig();
    saveRecipeConfig({ ...current, recurringRules: rules });
  }, []);

  const addRecurringRule = useCallback(async (rule: RecurringRule) => {
    const savedRule = await upsertRecurringRule(rule);
    const current = getRecipeConfig();
    const updatedRules = [...(current.recurringRules || []), savedRule];
    return hydrateRecipeConfig({ ...current, recurringRules: updatedRules });
  }, []);

  const editRecurringRule = useCallback(async (rule: RecurringRule) => {
    const savedRule = await upsertRecurringRule(rule);
    const current = getRecipeConfig();
    const updatedRules = (current.recurringRules || []).map((r) =>
      r.id === rule.id ? savedRule : r
    );
    return hydrateRecipeConfig({ ...current, recurringRules: updatedRules });
  }, []);

  const removeRecurringRule = useCallback(async (id: string) => {
    await deleteRecurringRule(id);
    const current = getRecipeConfig();
    const updatedRules = (current.recurringRules || []).filter(
      (r) => r.id !== id
    );
    return hydrateRecipeConfig({ ...current, recurringRules: updatedRules });
  }, []);

  const toggleRecurringRule = useCallback(async (id: string) => {
    const current = getRecipeConfig();
    const existing = (current.recurringRules || []).find((r) => r.id === id);
    if (!existing) return current;
    const savedRule = await toggleRecurringRuleActive(id, !existing.active);
    const updatedRules = (current.recurringRules || []).map((r) =>
      r.id === id ? savedRule : r
    );
    return hydrateRecipeConfig({ ...current, recurringRules: updatedRules });
  }, []);

  const markRulesLogged = useCallback(
    async (ids: string[], monthKey: string) => {
      await markRecurringRulesLogged(ids, monthKey);
      const current = getRecipeConfig();
      const idSet = new Set(ids);
      const updatedRules = (current.recurringRules || []).map((r) =>
        idSet.has(r.id) ? { ...r, lastLoggedMonth: monthKey } : r
      );
      return hydrateRecipeConfig({ ...current, recurringRules: updatedRules });
    },
    []
  );

  const value = useMemo<RecipeConfigContextValue>(
    () => ({
      config,
      openingBalance: config.openingBalance,
      investments: config.investments,
      recurringRules: config.recurringRules || [],
      setConfig,
      persistConfig,
      updateOpeningBalance,
      updateInvestments,
      updateRecurringRules,
      addRecurringRule,
      editRecurringRule,
      removeRecurringRule,
      toggleRecurringRule,
      markRulesLogged,
    }),
    [
      config,
      setConfig,
      persistConfig,
      updateOpeningBalance,
      updateInvestments,
      updateRecurringRules,
      addRecurringRule,
      editRecurringRule,
      removeRecurringRule,
      toggleRecurringRule,
      markRulesLogged,
    ]
  );

  return (
    <RecipeConfigContext.Provider value={value}>
      {children}
    </RecipeConfigContext.Provider>
  );
}

export function useRecipeConfig(): RecipeConfigContextValue {
  const ctx = useContext(RecipeConfigContext);
  if (!ctx) {
    throw new Error('useRecipeConfig must be used within RecipeConfigProvider');
  }
  return ctx;
}
