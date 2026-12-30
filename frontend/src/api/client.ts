import type {
  AiChatHistoryItem,
  AiGatewayKey,
  AiChatResponse,
  AiSummarizeResponse,
  AiUsageSummaryResponse,
  FxRateInfo,
  AnalyticsOverview,
  AppNotification,
  Category,
  CommitRiskReview,
  GitRepository,
  NotificationListResponse,
  Project,
  SyncLog,
  AiModelCatalogItem,
  AiModelPolicy,
  AiPolicySyncStats,
  AiPolicyResponse,
  AiUsageMeta,
  UserProfile,
  LogMonitorItem,
  LogMonitorPreset,
  LokiIntegrationConfig,
  UserAutomationSettings,
  UserHolidayItem,
  UserLeaveItem,
  UserSessionsResponse,
  UserWebhookKey,
  WorkItem,
  WorkItemFilters,
  WeeklyOverviewResponse,
  WeeklyPolishedReport,
  PolishedDay,
  WorkCalendarResponse,
} from '../types';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    ...(init.headers as Record<string, string> | undefined),
  };
  if (init.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const cleanPath = path.startsWith('/') ? path.slice(1) : path;
  const res = await fetch(cleanPath, {
    ...init,
    headers,
    credentials: 'include',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.error || `Request failed (${res.status})`, res.status);
  }
  return data as T;
}

export const api = {
  // Auth
  me: () => request<{ authenticated: boolean; username: string; user: UserProfile }>('/api/auth/me'),
  login: (username: string, password: string) =>
    request<{ authenticated: boolean; username: string; user: UserProfile }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  logout: () => request<{ authenticated: boolean }>('/api/auth/logout', { method: 'POST' }),

  // Profile, BYOK Gemini Key, Per-user Webhook Keys & Admin Users
  getProfile: () => request<{ user: UserProfile }>('/api/profile'),
  updateProfile: (payload: {
    display_name?: string;
    telegram_chat_id?: string | null;
    gemini_api_key?: string;
    clear_gemini_api_key?: boolean;
  }) =>
    request<{ user: UserProfile }>('/api/profile', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  changePassword: (current_password: string, new_password: string) =>
    request<{ ok: boolean }>('/api/profile/change-password', {
      method: 'POST',
      body: JSON.stringify({ current_password, new_password }),
    }),
  listSessions: () => request<UserSessionsResponse>('/api/profile/sessions'),
  revokeSession: (id: string) =>
    request<{ revoked: boolean }>(`/api/profile/sessions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  revokeOtherSessions: () =>
    request<{ revoked_count: number }>('/api/profile/sessions/revoke-others', {
      method: 'POST',
    }),
  listWebhookKeys: () => request<{ items: UserWebhookKey[] }>('/api/profile/webhook-keys'),
  createWebhookKey: (name: string) =>
    request<UserWebhookKey & { raw_key: string }>('/api/profile/webhook-keys', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  updateWebhookKey: (id: number, payload: { name?: string; is_active?: boolean }) =>
    request<UserWebhookKey>(`/api/profile/webhook-keys/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteWebhookKey: (id: number) =>
    request<{ deleted: boolean }>(`/api/profile/webhook-keys/${id}`, { method: 'DELETE' }),
  testWebhookNotification: () =>
    request<{ ok: boolean; push?: { sent_count: number; failed_count: number; skipped?: boolean } }>(
      '/api/profile/webhook-keys/test',
      { method: 'POST' }
    ),

  listAdminUsers: () => request<{ items: UserProfile[] }>('/api/admin/users'),
  createAdminUser: (payload: {
    username: string;
    display_name: string;
    password: string;
    role: 'admin' | 'user';
  }) =>
    request<UserProfile>('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateAdminUser: (
    id: number,
    payload: { display_name?: string; role?: 'admin' | 'user'; is_active?: boolean; password?: string }
  ) =>
    request<UserProfile>(`/api/admin/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteAdminUser: (id: number) =>
    request<{ deleted: boolean }>(`/api/admin/users/${id}`, { method: 'DELETE' }),

  // Projects
  listProjects: () => request<{ items: Project[] }>('/api/projects'),
  createProject: (payload: { name: string; slug: string; description?: string; color?: string }) =>
    request<Project>('/api/projects', { method: 'POST', body: JSON.stringify(payload) }),
  updateProject: (id: number, payload: Partial<Project>) =>
    request<Project>(`/api/projects/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteProject: (id: number) =>
    request<{ deleted: boolean; soft_deleted?: boolean; message?: string }>(`/api/projects/${id}`, {
      method: 'DELETE',
    }),

  // Categories
  listCategories: () => request<{ items: Category[] }>('/api/categories'),
  createCategory: (name: string) =>
    request<Category & { created: boolean }>('/api/categories', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  renameCategory: (id: number, name: string) =>
    request<Category>(`/api/categories/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    }),
  mergeCategories: (source_id: number, target_id: number) =>
    request<{ merged: boolean; moved_items: number }>('/api/categories/merge', {
      method: 'POST',
      body: JSON.stringify({ source_id, target_id }),
    }),
  deleteCategory: (id: number) =>
    request<{ deleted: boolean }>(`/api/categories/${id}`, { method: 'DELETE' }),

  // Repositories
  listRepositories: () =>
    request<{ items: GitRepository[]; sync_logs: SyncLog[] }>('/api/repositories'),
  createRepository: (payload: {
    project_id: number;
    name: string;
    repo_url: string;
    branch: string;
    auth_type: 'none' | 'token' | 'ssh';
    auth_username?: string | null;
    token?: string;
    copy_token_from_repo_id?: number;
    author_emails: string;
  }) =>
    request<GitRepository>('/api/repositories', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateRepository: (id: number, payload: Record<string, unknown>) =>
    request<GitRepository>(`/api/repositories/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteRepository: (id: number) =>
    request<{ deleted: boolean }>(`/api/repositories/${id}`, { method: 'DELETE' }),
  testConnectionPreview: (payload: {
    repository_id?: number | null;
    repo_url: string;
    branch: string;
    auth_type: 'none' | 'token' | 'ssh';
    auth_username?: string | null;
    token?: string;
    clear_token?: boolean;
    copy_token_from_repo_id?: number;
  }) =>
    request<{ ok: boolean; message: string; head_hash?: string }>('/api/repositories/test-connection', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  testConnection: (id: number) =>
    request<{ ok: boolean; message: string; head_hash?: string }>(
      `/api/repositories/${id}/test-connection`,
      { method: 'POST' }
    ),
  syncRepository: (id: number, since_days?: number) =>
    request<{ status: string; commits_fetched: number; commits_scanned: number }>(
      `/api/repositories/${id}/sync`,
      {
        method: 'POST',
        body: JSON.stringify(since_days ? { since_days } : {}),
      }
    ),
  syncAllRepositories: (options?: {
    since_days?: number;
    stale_only?: boolean;
    max_age_hours?: number;
    max_age_minutes?: number;
    smart_check?: boolean;
  }) =>
    request<{
      total_active: number;
      targeted_count: number;
      synced_count: number;
      unchanged_count?: number;
      skipped_count: number;
      failed_count: number;
      total_commits_fetched: number;
      results: Array<{
        repository_id: number;
        name: string;
        status: 'success' | 'unchanged' | 'failed';
        commits_fetched?: number;
        commits_scanned?: number;
        error?: string;
      }>;
    }>('/api/repositories/sync-all', {
      method: 'POST',
      body: JSON.stringify(options || {}),
    }),

  // Work Items
  listWorkItems: (filters: Partial<WorkItemFilters>) => {
    const sp = new URLSearchParams();
    if (filters.start_date) sp.set('start_date', filters.start_date);
    if (filters.end_date) sp.set('end_date', filters.end_date);
    if (filters.project_id) sp.set('project_id', filters.project_id);
    if (filters.source_type) sp.set('source_type', filters.source_type);
    if (filters.category_id) sp.set('category_id', filters.category_id);
    if (filters.status) sp.set('status', filters.status);
    if (filters.is_pinned) sp.set('is_pinned', 'true');
    if (filters.q) sp.set('q', filters.q);
    const qs = sp.toString();
    return request<{ items: WorkItem[]; count: number }>(`/api/work-items${qs ? `?${qs}` : ''}`);
  },
  createWorkItem: (payload: {
    project_id?: number | null;
    work_date: string;
    started_date?: string | null;
    work_time?: string | null;
    category_id?: number | null;
    category_name?: string;
    title: string;
    summary?: string | null;
    status?: 'done' | 'in_progress' | 'blocker';
    is_pinned?: boolean;
  }) =>
    request<{ item: WorkItem; category_created: boolean }>('/api/work-items', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateWorkItem: (id: number, payload: Record<string, unknown>) =>
    request<WorkItem>(`/api/work-items/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteWorkItem: (id: number) =>
    request<{ deleted: boolean }>(`/api/work-items/${id}`, { method: 'DELETE' }),
  getCommitRiskReview: (id: number) =>
    request<CommitRiskReview>(`/api/work-items/${id}/risk-review`),
  analyzeCommitRisk: (id: number, force = false) =>
    request<CommitRiskReview>(`/api/work-items/${id}/analyze-risk`, {
      method: 'POST',
      body: JSON.stringify({ force }),
    }),
  updateCommitRiskChecklist: (id: number, checked_checklist: number[]) =>
    request<CommitRiskReview>(`/api/work-items/${id}/risk-review/checklist`, {
      method: 'PATCH',
      body: JSON.stringify({ checked_checklist }),
    }),
  sendCommitRiskToTelegram: (id: number) =>
    request<{ sent: boolean; chunks: number }>(`/api/work-items/${id}/risk-review/telegram`, {
      method: 'POST',
    }),

  // AI
  summarize: (payload: {
    start_date?: string;
    end_date?: string;
    project_id?: number | null;
    source_type?: 'git' | 'manual';
    category_id?: number | null;
    status?: 'done' | 'in_progress' | 'blocker';
    is_pinned?: boolean;
    q?: string;
    tone: 'executive' | 'technical' | 'line';
  }) =>
    request<AiSummarizeResponse>('/api/ai/summarize', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  chat: (message: string) =>
    request<AiChatResponse>('/api/ai/chat', {
      method: 'POST',
      body: JSON.stringify({ message }),
    }),
  getAiPolicy: () => request<AiPolicyResponse>('/api/ai/policy'),
  updateAiPreferences: (payload: {
    ai_primary_model?: string | null;
    ai_lite_model?: string | null;
    ai_style_preset?: string;
    ai_custom_instructions?: string | null;
    ai_apply_to_commit_review?: boolean;
  }) =>
    request<{ user: UserProfile }>('/api/profile/ai-preferences', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  previewAiStyle: (payload: {
    ai_primary_model?: string | null;
    ai_style_preset?: string;
    ai_custom_instructions?: string;
  }) =>
    request<{ preview_text: string; model_used: string; usage?: AiUsageMeta | null }>(
      '/api/ai/style-preview',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  getAdminAiPolicy: () =>
    request<{ policy: AiModelPolicy; catalog: AiModelCatalogItem[] }>('/api/admin/ai-policy'),
  updateAdminAiPolicy: (payload: {
    allowed_models?: string[];
    custom_models?: Array<{ id: string; label: string }>;
    primary_fallback_chain?: string[];
    lite_fallback_chain?: string[];
    pricing_overrides?: Array<{
      id: string;
      label?: string;
      input?: number | null;
      output?: number | null;
      cached?: number | null;
      manual_override?: boolean;
    }>;
    default_primary_model?: string;
    default_lite_model?: string;
    max_custom_instructions_length?: number;
  }) =>
    request<{ policy: AiModelPolicy; catalog: AiModelCatalogItem[] }>('/api/admin/ai-policy', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  syncAdminAiPolicy: () =>
    request<{ policy: AiModelPolicy; catalog: AiModelCatalogItem[]; sync_stats: AiPolicySyncStats }>(
      '/api/admin/ai-policy/sync',
      { method: 'POST' }
    ),
  getChatHistory: (limit = 100) =>
    request<{ items: AiChatHistoryItem[] }>(`/api/ai/chat/history?limit=${limit}`),
  clearChatHistory: () =>
    request<{ cleared: boolean }>('/api/ai/chat/history', {
      method: 'DELETE',
    }),
  getAiUsage: (params: { days?: number; feature?: string; model?: string; limit?: number } = {}) => {
    const sp = new URLSearchParams();
    if (params.days !== undefined) sp.set('days', String(params.days));
    if (params.feature) sp.set('feature', params.feature);
    if (params.model) sp.set('model', params.model);
    if (params.limit) sp.set('limit', String(params.limit));
    const qs = sp.toString();
    return request<AiUsageSummaryResponse>(`/api/ai/usage${qs ? `?${qs}` : ''}`);
  },
  clearAiUsage: () =>
    request<{ cleared: boolean }>('/api/ai/usage', {
      method: 'DELETE',
    }),
  getFxRate: () => request<FxRateInfo>('/api/ai/fx-rate'),
  refreshFxRate: () => request<FxRateInfo>('/api/ai/fx-rate/refresh', { method: 'POST' }),
  updateFxMarkup: (markup_pct: number) =>
    request<FxRateInfo>('/api/ai/fx-rate', {
      method: 'PATCH',
      body: JSON.stringify({ markup_pct }),
    }),
  listGatewayKeys: () =>
    request<{ items: AiGatewayKey[] }>('/api/ai-gateway/keys'),
  createGatewayKey: (payload: {
    name: string;
    description?: string | null;
    monthly_budget_usd?: number | null;
  }) =>
    request<AiGatewayKey & { raw_key: string }>('/api/ai-gateway/keys', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateGatewayKey: (
    id: number,
    payload: {
      name?: string;
      description?: string | null;
      is_active?: boolean;
      monthly_budget_usd?: number | null;
    }
  ) =>
    request<AiGatewayKey>(`/api/ai-gateway/keys/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteGatewayKey: (id: number) =>
    request<{ deleted: boolean }>(`/api/ai-gateway/keys/${id}`, {
      method: 'DELETE',
    }),

  // Analytics & Hybrid Work Calendar
  getAnalyticsOverview: (params: {
    start_date?: string;
    end_date?: string;
    project_id?: number;
    heatmap_days?: number;
  } = {}) => {
    const sp = new URLSearchParams();
    if (params.start_date) sp.set('start_date', params.start_date);
    if (params.end_date) sp.set('end_date', params.end_date);
    if (params.project_id) sp.set('project_id', String(params.project_id));
    if (params.heatmap_days) sp.set('heatmap_days', String(params.heatmap_days));
    const qs = sp.toString();
    return request<AnalyticsOverview>(`/api/analytics/overview${qs ? `?${qs}` : ''}`);
  },
  getWorkCalendar: (params: {
    month?: string;
    project_id?: number;
    auto_span?: boolean;
    max_span_days?: number;
  } = {}) => {
    const sp = new URLSearchParams();
    if (params.month) sp.set('month', params.month);
    if (params.project_id) sp.set('project_id', String(params.project_id));
    if (params.auto_span !== undefined) sp.set('auto_span', String(params.auto_span));
    if (params.max_span_days) sp.set('max_span_days', String(params.max_span_days));
    const qs = sp.toString();
    return request<WorkCalendarResponse>(`/api/analytics/calendar${qs ? `?${qs}` : ''}`);
  },
  getWeeklyOverview: (params: {
    week_start?: string;
    include_sunday?: boolean;
    project_id?: number;
    auto_span?: boolean;
    max_span_days?: number;
  } = {}) => {
    const sp = new URLSearchParams();
    if (params.week_start) sp.set('week_start', params.week_start);
    if (params.include_sunday !== undefined) sp.set('include_sunday', String(params.include_sunday));
    if (params.project_id) sp.set('project_id', String(params.project_id));
    if (params.auto_span !== undefined) sp.set('auto_span', String(params.auto_span));
    if (params.max_span_days) sp.set('max_span_days', String(params.max_span_days));
    const qs = sp.toString();
    return request<WeeklyOverviewResponse>(`/api/analytics/weekly${qs ? `?${qs}` : ''}`);
  },
  polishWeeklyOverview: (payload: {
    week_start: string;
    include_sunday: boolean;
    project_id?: number | null;
    hidden_ids: number[];
    force?: boolean;
  }) =>
    request<{ report: WeeklyPolishedReport; cached: boolean }>('/api/analytics/weekly/polish', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateWeeklyPolishedReport: (payload: {
    week_start: string;
    include_sunday: boolean;
    project_id?: number | null;
    headline: string;
    days: PolishedDay[];
    overall_note: string;
  }) =>
    request<{ report: WeeklyPolishedReport }>('/api/analytics/weekly/polish', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteWeeklyPolishedReport: (params: {
    week_start: string;
    include_sunday: boolean;
    project_id?: number | null;
  }) => {
    const sp = new URLSearchParams();
    sp.set('week_start', params.week_start);
    sp.set('include_sunday', String(params.include_sunday));
    if (params.project_id) sp.set('project_id', String(params.project_id));
    return request<{ deleted: boolean }>(`/api/analytics/weekly/polish?${sp.toString()}`, {
      method: 'DELETE',
    });
  },

  // Notifications & FCM
  getFcmWebConfig: () =>
    request<{
      configured: boolean;
      firebase_config: {
        apiKey: string;
        authDomain?: string;
        projectId: string;
        storageBucket?: string;
        messagingSenderId?: string;
        appId: string;
        measurementId?: string;
      } | null;
      vapid_public_key: string;
    }>('/api/notifications/fcm-web-config'),
  listNotifications: (limit = 30) =>
    request<NotificationListResponse>(`/api/notifications?limit=${limit}`),
  markNotificationRead: (id: number) =>
    request<{ ok: boolean }>(`/api/notifications/${id}/read`, { method: 'POST' }),
  markAllNotificationsRead: () =>
    request<{ ok: boolean; updated: number }>('/api/notifications/read-all', { method: 'POST' }),
  deleteNotification: (id: number) =>
    request<{ ok: boolean }>(`/api/notifications/${id}`, { method: 'DELETE' }),
  deleteNotifications: (ids: number[]) =>
    request<{ ok: boolean; deleted: number }>('/api/notifications/delete-batch', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    }),
  clearAllNotifications: () =>
    request<{ ok: boolean; deleted: number }>('/api/notifications', { method: 'DELETE' }),
  registerFcmToken: (token: string, device_label?: string) =>
    request<{ ok: boolean }>('/api/notifications/fcm-token', {
      method: 'POST',
      body: JSON.stringify({ token, device_label }),
    }),
  sendTestNotification: () =>
    request<{
      notification: AppNotification;
      push: { sent_count: number; failed_count: number; skipped?: boolean; error?: string | null };
    }>('/api/notifications/test', { method: 'POST' }),

  // Leaves
  listLeaves: (params?: { start_date?: string; end_date?: string; leave_date?: string }) => {
    const sp = new URLSearchParams();
    if (params?.start_date) sp.set('start_date', params.start_date);
    if (params?.end_date) sp.set('end_date', params.end_date);
    if (params?.leave_date) sp.set('leave_date', params.leave_date);
    const qs = sp.toString();
    return request<{ items: UserLeaveItem[] }>(`/api/leaves${qs ? `?${qs}` : ''}`);
  },
  createLeave: (payload: {
    leave_date: string;
    leave_type?: UserLeaveItem['leave_type'];
    scope?: UserLeaveItem['scope'];
    start_time?: string | null;
    end_time?: string | null;
    note?: string | null;
    source?: 'chat' | 'manual' | 'humansoft';
    mute_attendance_alerts?: boolean;
  }) =>
    request<UserLeaveItem>('/api/leaves', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteLeave: (id: number) =>
    request<{ deleted: boolean }>(`/api/leaves/${id}`, {
      method: 'DELETE',
    }),

  // Holidays (per-user: public / company / shift_off)
  listHolidays: (params?: { start_date?: string; end_date?: string; holiday_date?: string; holiday_type?: UserHolidayItem['holiday_type'] }) => {
    const sp = new URLSearchParams();
    if (params?.start_date) sp.set('start_date', params.start_date);
    if (params?.end_date) sp.set('end_date', params.end_date);
    if (params?.holiday_date) sp.set('holiday_date', params.holiday_date);
    if (params?.holiday_type) sp.set('holiday_type', params.holiday_type);
    const qs = sp.toString();
    return request<{ items: UserHolidayItem[] }>(`/api/holidays${qs ? `?${qs}` : ''}`);
  },
  createHoliday: (payload: {
    holiday_date: string;
    name: string;
    holiday_type?: UserHolidayItem['holiday_type'];
    note?: string | null;
    source?: 'chat' | 'manual';
  }) =>
    request<UserHolidayItem>('/api/holidays', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateHoliday: (
    id: number,
    payload: {
      holiday_date?: string;
      name?: string;
      holiday_type?: UserHolidayItem['holiday_type'];
      note?: string | null;
    }
  ) =>
    request<UserHolidayItem>(`/api/holidays/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteHoliday: (id: number) =>
    request<{ deleted: boolean }>(`/api/holidays/${id}`, {
      method: 'DELETE',
    }),

  // Universal Settings: Automation, Loki Integration & Log Monitors
  getAutomationSettings: () =>
    request<{ settings: UserAutomationSettings }>('/api/settings/automation'),
  updateAutomationSettings: (payload: Partial<UserAutomationSettings>) =>
    request<{ settings: UserAutomationSettings }>('/api/settings/automation', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  runWeeklyDigestNow: () =>
    request<{
      ok: boolean;
      skipped: boolean;
      item_count: number;
      settings: UserAutomationSettings;
    }>('/api/settings/automation/weekly-digest/run', { method: 'POST' }),

  getLokiConfig: () =>
    request<{ config: LokiIntegrationConfig }>('/api/settings/integrations/loki'),
  updateLokiConfig: (payload: Partial<LokiIntegrationConfig>) =>
    request<{ config: LokiIntegrationConfig }>('/api/settings/integrations/loki', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  testLokiConnection: (base_url?: string) =>
    request<{ ok: boolean; status?: number; message: string; labels_sample?: string[] }>(
      '/api/settings/integrations/loki/test',
      {
        method: 'POST',
        body: JSON.stringify({ base_url: base_url || '' }),
      }
    ),

  listLogMonitors: () => request<{ monitors: LogMonitorItem[] }>('/api/settings/log-monitors'),
  createLogMonitor: (payload: {
    name: string;
    preset: LogMonitorPreset;
    loki_query: string;
    schedule_time: string;
    enabled: boolean;
    use_ai: boolean;
    send_fcm: boolean;
    target_usernames?: string;
  }) =>
    request<{ monitor: LogMonitorItem }>('/api/settings/log-monitors', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateLogMonitor: (id: number, payload: Partial<LogMonitorItem>) =>
    request<{ monitor: LogMonitorItem }>(`/api/settings/log-monitors/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteLogMonitor: (id: number) =>
    request<{ deleted: boolean }>(`/api/settings/log-monitors/${id}`, {
      method: 'DELETE',
    }),
  runLogMonitorNow: (id: number, date?: string) =>
    request<{ ok: boolean; monitor_id: number; run_date: string; summary: string }>(
      `/api/settings/log-monitors/${id}/run`,
      {
        method: 'POST',
        body: JSON.stringify(date ? { date } : {}),
      }
    ),

  // Weekly Report Automation Queue (LINE / UI Automation)
  getWeeklyAutomationImageStatus: (week_start: string) =>
    request<{
      image: {
        id: number;
        week_start: string;
        week_end: string;
        is_polished: boolean;
        file_size: number;
        updated_at: string;
      } | null;
    }>(`/api/automation/weekly-report/image?week_start=${encodeURIComponent(week_start)}`),
  uploadWeeklyAutomationImage: (payload: {
    week_start: string;
    week_end: string;
    is_polished: boolean;
    image_base64: string;
  }) =>
    request<{
      ok: boolean;
      image: {
        id: number;
        week_start: string;
        week_end: string;
        is_polished: boolean;
        file_size: number;
        updated_at: string;
      };
    }>('/api/automation/weekly-report/image', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteWeeklyAutomationImage: (week_start: string) =>
    request<{ ok: boolean; deleted: boolean }>(
      `/api/automation/weekly-report/image?week_start=${encodeURIComponent(week_start)}`,
      { method: 'DELETE' }
    ),
};
