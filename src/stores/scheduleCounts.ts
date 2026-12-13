import { create } from 'zustand';

// The sidebar can paint before the scheduling commands and listeners load.
export const useScheduleCounts = create(() => ({ active: 0, unread: 0 }));
