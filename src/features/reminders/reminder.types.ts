export type ReminderSchedule =
  | { mode: 'weekly' | 'biweekly'; anchorDate: string; time: string }
  | { mode: 'interval'; anchorDate: string; time: string; intervalDays: number }
  | { mode: 'monthly'; anchorDate: string; time: string }
  | { mode: 'weekdays'; anchorDate: string; time: string; weekdays: number[] };

export interface Reminder {
  supplierId: number;
  schedule: ReminderSchedule;
  chatId: number;
  enabled: boolean;
  nextAt: string;
  revision: number;
}
