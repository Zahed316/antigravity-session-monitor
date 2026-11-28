import type {
  AccountAuthStatus,
  CallUsagePoint,
  DetailsSectionId,
  ManagedAccount,
  MonitorState,
  OverviewSectionId,
  PanelLayoutState,
  PanelSectionId,
  PanelTabId,
  QuotaPool,
  QuotaSnapshot,
  QuotaWindow,
  SessionNode,
} from '../types.ts';
import {
  formatCompactTokens,
  formatRemainingPct,
  formatResetCountdown,
  formatResetDateTime,
  formatStaleSince,
  resolveActiveAccountView,
} from './statusBar.ts';

export interface PanelUiState {
  activeTab?: PanelTabId;
  expandedIds?: ReadonlySet<string> | string[];
  breakdownOpen?: boolean;
  openHelpIds?: ReadonlySet<string> | string[];
  helpLang?: 'en' | 'fa';
  expandedLists?: ReadonlySet<string> | string[];
  layout?: PanelLayoutState;
  accountSearch?: string;
  accountGroupFilter?: string;
  /** Per-Account snapshots (with AccountStore staleness applied) for the Quota Matrix. */
  matrixSnapshots?: Record<string, QuotaSnapshot | null>;
}

interface HelpItem {
  term: string;
  desc: string;
}

interface HelpLocale {
  title: string;
  items: HelpItem[];
}

interface HelpDefinition extends HelpLocale {
  fa?: HelpLocale;
}

const SECTION_HELP: Record<string, HelpDefinition> = {
  'tab-overview': {
    title: 'Overview Tab Guide',
    items: [
      {
        term: 'Purpose',
        desc: 'Live dashboard for your active account quota pools, workspace sessions, and unattached subagents.',
      },
      {
        term: 'Scope & Refresh',
        desc: 'Use the top-bar Scope toggle to switch between Current Workspace and All Workspaces, or click Refresh to poll immediately.',
      },
      {
        term: 'Drag & Collapse',
        desc: 'Drag tabs or section grips (⋮⋮) to reorder windows, and use ▾/▸ to collapse sections you do not need.',
      },
    ],
    fa: {
      title: 'راهنمای تب نمای کلی (Overview)',
      items: [
        {
          term: 'کاربرد',
          desc: 'داشبورد زنده برای مشاهده سهمیه (Quota) اکانت فعال، لیست نشست‌ها (Sessions) و ساب‌ایجنت‌های بدون والد.',
        },
        {
          term: 'محدوده و بروزرسانی',
          desc: 'از دکمه Scope در نوار بالا برای جابه‌جایی بین فضای کاری فعلی و همه فضاها استفاده کنید، یا Refresh را بزنید.',
        },
        {
          term: 'چیدمان و جمع‌کردن',
          desc: 'با گرفتن دستگیره (⋮⋮) پنجره‌ها را جابه‌جا کنید و با ▾/▸ بخش‌های اضافی را ببندید.',
        },
      ],
    },
  },
  'tab-details': {
    title: 'Details Tab Guide',
    items: [
      {
        term: 'Session Deep-Dive',
        desc: 'Inspects token usage, cache hit efficiency, subagents, and context growth for the currently selected session.',
      },
      {
        term: 'Switching Sessions',
        desc: 'Click any session in Overview or any subagent row in Details to inspect its full metrics.',
      },
    ],
    fa: {
      title: 'راهنمای تب جزئیات (Details)',
      items: [
        {
          term: 'بررسی دقیق نشست',
          desc: 'مصرف توکن، راندمان کش، ساب‌ایجنت‌ها و نمودار رشد کانتکست برای نشست انتخاب‌شده را نمایش می‌دهد.',
        },
        {
          term: 'تغییر نشست',
          desc: 'روی هر نشست در تب Overview یا هر ساب‌ایجنت در این تب کلیک کنید تا جزئیات آن باز شود.',
        },
      ],
    },
  },
  'tab-accounts': {
    title: 'Accounts Tab Guide',
    items: [
      {
        term: 'Multi-Account Control',
        desc: 'Save, search, switch, and re-authenticate Antigravity accounts, and compare remaining quota across accounts.',
      },
      {
        term: 'Backups & Diagnostics',
        desc: 'Export 30-day quota history or account lists, and inspect or reconnect the local Antigravity Hub.',
      },
    ],
    fa: {
      title: 'راهنمای تب اکانت‌ها (Accounts)',
      items: [
        {
          term: 'مدیریت چند اکانت',
          desc: 'ذخیره، جستجو، جابه‌جایی و احراز هویت مجدد اکانت‌های Antigravity و مقایسه سهمیه باقی‌مانده آن‌ها.',
        },
        {
          term: 'پشتیبان‌گیری و عیب‌یابی',
          desc: 'خروجی گرفتن از تاریخچه ۳۰ روزه و بررسی یا اتصال مجدد به هاب محلی Antigravity.',
        },
      ],
    },
  },
  'quota-pools': {
    title: 'How to Read Quota Pools',
    items: [
      {
        term: '5-Hour Pool (Short-Term Burst)',
        desc: 'A rolling 5-hour quota that continuously refills as older requests expire. Ideal for tracking short, intense coding sessions.',
      },
      {
        term: 'Weekly Pool (Long-Term Allowance)',
        desc: 'Your total quota allowance for the entire 7-day period. Resets on a fixed weekly schedule.',
      },
      {
        term: 'Remaining % & Bar Colors',
        desc: 'Green (>20%): Healthy quota left. Yellow (≤20%): Running low—consider pacing prompts or switching models. Red (0%): Exhausted until quota refills.',
      },
      {
        term: 'Countdown & Next Reset Date/Time',
        desc: 'Shows how much time remains alongside the exact local date & time (e.g. Nov 15, 21:30) when that pool will reset or begin refilling.',
      },
      {
        term: 'Independent Model Pools',
        desc: 'Gemini, Argon, and Claude & GPT have separate quotas; using one pool does not drain the others.',
      },
    ],
    fa: {
      title: 'راهنمای خواندن سهمیه‌ها (Quota Pools)',
      items: [
        {
          term: 'سهمیه ۵ ساعته (کوتاه‌مدت)',
          desc: 'سهمیه چرخشی ۵ ساعته که با گذشت زمان و منقضی شدن درخواست‌های قبلی دوباره پر می‌شود.',
        },
        {
          term: 'سهمیه هفتگی (بلندمدت)',
          desc: 'کل سهمیه مجاز شما در طول ۷ روز که طبق زمان‌بندی ثابت هفتگی صفر و تمدید می‌شود.',
        },
        {
          term: 'درصد باقی‌مانده و رنگ نوار',
          desc: 'سبز (>۲۰٪): وضعیت مناسب. زرد (≤۲۰٪): رو به اتمام. قرمز (۰٪): سهمیه تمام شده تا زمان ریست بعدی.',
        },
        {
          term: 'شمارش معکوس و زمان ریست',
          desc: 'مدت زمان باقی‌مانده تا ریست بعدی را همراه با تاریخ و ساعت دقیق محلی نمایش می‌دهد.',
        },
        {
          term: 'استخرهای مستقل مدل‌ها',
          desc: 'مدل‌های Gemini و Claude & GPT سهمیه جداگانه دارند و مصرف یکی روی دیگری اثر نمی‌گذارد.',
        },
      ],
    },
  },
  'sessions': {
    title: 'How to Read Sessions',
    items: [
      {
        term: 'Session Hierarchy',
        desc: 'All active conversations and background tasks in your workspace. Subagents are nested under their parent session.',
      },
      {
        term: 'Status Dots',
        desc: 'Blue (pulsing): AI is actively generating or running commands. Green: Session is idle and waiting for your prompt. Muted: Completed or killed.',
      },
      {
        term: 'Context Meter (e.g. 45k/256k · 18%)',
        desc: 'How full the conversation memory is compared to the model maximum limit. When full, earlier messages are automatically summarized (compacted).',
      },
      {
        term: 'Subagents (▾ N sub)',
        desc: 'Background agents spawned to perform specific sub-tasks. Click to expand or collapse child sessions.',
      },
      {
        term: 'Pin Button',
        desc: 'Pins this session to your VS Code status bar for quick glance tracking anywhere in the editor.',
      },
    ],
    fa: {
      title: 'راهنمای پنجره نشست‌ها (Sessions)',
      items: [
        {
          term: 'ساختار سلسله‌مراتبی',
          desc: 'تمام گفتگوهای فعال و کارهای پس‌زمینه را نشان می‌دهد. ساب‌ایجنت‌ها زیرمجموعه نشست والد خود قرار می‌گیرند.',
        },
        {
          term: 'نقطه وضعیت',
          desc: 'آبی (چشمک‌زن): در حال پاسخ یا اجرای دستور. سبز: آماده دریافت پیام. خاکستری: متوقف یا بسته‌شده.',
        },
        {
          term: 'نوار کانتکست (مثلاً 45k/256k · 18%)',
          desc: 'میزان پر بودن حافظه گفتگو نسبت به سقف مدل. هنگام پر شدن، پیام‌های قبلی به صورت خودکار خلاصه می‌شوند.',
        },
        {
          term: 'ساب‌ایجنت‌ها (▾ N sub)',
          desc: 'ایجنت‌های کمکی پس‌زمینه برای انجام کارهای تخصصی. برای باز یا بسته کردن لیست کلیک کنید.',
        },
        {
          term: 'دکمه Pin',
          desc: 'نشست را به نوار وضعیت پایین VS Code سنجاق می‌کند تا همیشه در دسترس باشد.',
        },
      ],
    },
  },
  'unattached': {
    title: 'How to Read Unattached Subagents',
    items: [
      {
        term: 'Orphaned / Standalone Subagents',
        desc: 'Background subagents whose parent conversation could not be matched (e.g. started before monitoring or in another root).',
      },
      {
        term: 'Inspection & Pinning',
        desc: 'Click any row to inspect its tokens and context growth in Details, or pin it to the status bar.',
      },
    ],
    fa: {
      title: 'راهنمای ساب‌ایجنت‌های بدون والد',
      items: [
        {
          term: 'ساب‌ایجنت‌های مستقل',
          desc: 'ساب‌ایجنت‌هایی که نشست والد آن‌ها پیدا نشده (مثلاً قبل از شروع مانیتورینگ یا در ریشه دیگر ساخته شده‌اند).',
        },
        {
          term: 'بررسی و سنجاق',
          desc: 'برای دیدن مصرف توکن و نمودار کانتکست روی ردیف کلیک کنید یا آن را به نوار وضعیت سنجاق کنید.',
        },
      ],
    },
  },
  'session-kpis': {
    title: 'How to Read Session Metrics',
    items: [
      {
        term: 'Context Window',
        desc: 'The memory size of the prompt sent to the AI on the latest turn versus the model maximum context limit.',
      },
      {
        term: 'Fresh Tokens',
        desc: 'Brand-new prompt instructions, user messages, and newly read files sent to the model on this turn.',
      },
      {
        term: 'Cache Read Tokens',
        desc: 'Prior conversation history and project files read cheaply from Antigravity prompt cache.',
      },
      {
        term: 'Output Tokens',
        desc: 'Words and code generated by the AI, including internal thinking tokens and visible responses.',
      },
      {
        term: 'Cache Efficiency (vol% & hit rate)',
        desc: 'Percentage of input tokens served from cache. Higher cache volume saves your quota and speeds up response times.',
      },
      {
        term: 'Activity (Calls & Compactions)',
        desc: 'Total API turns taken and how many times conversation history was compressed to fit within context limits.',
      },
    ],
    fa: {
      title: 'راهنمای شاخص‌های نشست (Session Metrics)',
      items: [
        {
          term: 'پنجره کانتکست (Context Window)',
          desc: 'حجم حافظه استفاده‌شده در آخرین درخواست نسبت به حداکثر ظرفیت مجاز مدل.',
        },
        {
          term: 'توکن‌های جدید (Fresh Tokens)',
          desc: 'دستورات، پیام‌های جدید کاربر و فایل‌های تازه‌خوانده‌شده که در این نوبت ارسال شده‌اند.',
        },
        {
          term: 'توکن‌های کش (Cache Read)',
          desc: 'تاریخچه قبلی گفتگو و فایل‌هایی که با هزینه کم از کش Antigravity خوانده شده‌اند.',
        },
        {
          term: 'توکن‌های خروجی (Output)',
          desc: 'متن و کد تولیدشده توسط هوش مصنوعی شامل توکن‌های تفکر داخلی و پاسخ نهایی.',
        },
        {
          term: 'راندمان کش (vol% و hit rate)',
          desc: 'درصد توکن‌های ورودی که از کش تامین شده‌اند. درصد بالاتر یعنی صرفه‌جویی بیشتر در سهمیه و سرعت بالاتر.',
        },
        {
          term: 'فعالیت (Calls & Compactions)',
          desc: 'تعداد کل فراخوانی‌های API و دفعاتی که تاریخچه گفتگو برای آزادسازی حافظه فشرده شده است.',
        },
      ],
    },
  },
  'breakdown': {
    title: 'How to Read Own vs Rolled-up Breakdown',
    items: [
      {
        term: 'Own (Parent)',
        desc: 'Tokens, cache reads, and API calls consumed strictly by the main chat session with you.',
      },
      {
        term: 'Rolled-up (Total)',
        desc: 'Combined usage of the main chat session plus all background helper subagents spawned by it.',
      },
      {
        term: 'Why this matters',
        desc: 'Quickly see whether high token burn is driven by the main chat or by background research/test subagents.',
      },
    ],
    fa: {
      title: 'راهنمای تفکیک مصرف اصلی و تجمیعی',
      items: [
        {
          term: 'مصرف اصلی (Own)',
          desc: 'توکن‌ها و فراخوانی‌هایی که فقط توسط گفتگوی اصلی شما مصرف شده است.',
        },
        {
          term: 'مصرف تجمیعی (Rolled-up)',
          desc: 'مجموع مصرف گفتگوی اصلی به همراه تمام ساب‌ایجنت‌های کمکی آن.',
        },
        {
          term: 'چرا مهم است؟',
          desc: 'کمک می‌کند سریع بفهمید مصرف بالای توکن از گفتگوی اصلی بوده یا از ساب‌ایجنت‌های پس‌زمینه.',
        },
      ],
    },
  },
  'subagents': {
    title: 'How to Read Subagents',
    items: [
      {
        term: 'Autonomous Helper Agents',
        desc: 'Specialized subagents spawned to research code, run test suites, or execute tasks concurrently in the background.',
      },
      {
        term: 'Context & Token Burn',
        desc: 'Individual memory utilization and fresh vs output tokens consumed by each helper agent.',
      },
      {
        term: 'Inspection',
        desc: 'Click any subagent row to switch to its full detail view and call history.',
      },
    ],
    fa: {
      title: 'راهنمای پنجره ساب‌ایجنت‌ها',
      items: [
        {
          term: 'ایجنت‌های کمکی مستقل',
          desc: 'ساب‌ایجنت‌هایی که برای جستجو در کد، اجرای تست یا انجام کارهای هم‌زمان در پس‌زمینه ساخته شده‌اند.',
        },
        {
          term: 'کانتکست و مصرف توکن',
          desc: 'میزان حافظه اشغال‌شده و توکن‌های جدید/خروجی مصرف‌شده توسط هر ساب‌ایجنت.',
        },
        {
          term: 'بررسی دقیق',
          desc: 'روی هر ردیف کلیک کنید تا جزئیات کامل و نمودار همان ساب‌ایجنت نمایش داده شود.',
        },
      ],
    },
  },
  'context-growth': {
    title: 'How to Read Context Growth & Compactions',
    items: [
      {
        term: 'Growth Curve (Blue)',
        desc: 'Visualizes the conversation context size over successive API turns as files and dialogue accumulate.',
      },
      {
        term: 'Dashed Lines (Compactions)',
        desc: 'Points where Antigravity automatically summarized conversation history to free memory before reaching context limits.',
      },
      {
        term: 'Latest Call Breakdown',
        desc: 'Pills showing which token categories (system prompt, conversation, tool outputs) took up space on the most recent turn.',
      },
    ],
    fa: {
      title: 'راهنمای نمودار رشد کانتکست و فشرده‌سازی',
      items: [
        {
          term: 'منحنی رشد (آبی)',
          desc: 'روند افزایش حجم کانتکست گفتگو را در نوبت‌های متوالی API نشان می‌دهد.',
        },
        {
          term: 'خطوط نقطه‌چین (Compactions)',
          desc: 'نقاطی که Antigravity به صورت خودکار تاریخچه را خلاصه کرده تا حافظه پر نشود.',
        },
        {
          term: 'تفکیک آخرین فراخوانی',
          desc: 'نشان می‌دهد در آخرین نوبت چه بخش‌هایی (سیستم، گفتگو، خروجی ابزارها) فضا اشغال کرده‌اند.',
        },
      ],
    },
  },
  'saved-accounts': {
    title: 'How to Use Saved Accounts',
    items: [
      {
        term: 'Save Current / Sign In',
        desc: 'Capture the currently signed-in IDE credential into the OS keyring vault, or start an official sign-in flow.',
      },
      {
        term: 'Switch & Re-auth',
        desc: 'Switch between saved accounts with one click, or trigger Re-auth when a token expires.',
      },
      {
        term: 'Label, Group & Color',
        desc: 'Organize accounts with custom labels, groups, and color tags, and filter them via the search bar.',
      },
    ],
    fa: {
      title: 'راهنمای پنجره اکانت‌های ذخیره‌شده',
      items: [
        {
          term: 'ذخیره یا ورود (Save Current / Sign In)',
          desc: 'ذخیره اطلاعات اکانت فعال فعلی در گاوصندوق سیستم‌عامل، یا ورود به یک اکانت جدید.',
        },
        {
          term: 'جابه‌جایی و ورود مجدد (Switch / Re-auth)',
          desc: 'تغییر اکانت با یک کلیک، یا احراز هویت مجدد در صورت منقضی شدن توکن.',
        },
        {
          term: 'برچسب و گروه‌بندی',
          desc: 'برای اکانت‌ها نام مستعار، گروه و رنگ تعریف کنید و از کادر جستجو برای فیلتر استفاده کنید.',
        },
      ],
    },
  },
  'quota-matrix': {
    title: 'How to Read Multi-Account Quota Matrix',
    items: [
      {
        term: 'Cross-Account Comparison',
        desc: 'Compares 5-hour and Weekly remaining quota across Gemini and Claude & GPT for every saved account.',
      },
      {
        term: 'Stale / Reset Passed',
        desc: 'Inactive accounts show their last observed snapshot; "Reset passed · stale" means the reset time elapsed since the last poll.',
      },
    ],
    fa: {
      title: 'راهنمای ماتریس سهمیه اکانت‌ها',
      items: [
        {
          term: 'مقایسه همه اکانت‌ها',
          desc: 'درصد باقی‌مانده ۵ ساعته و هفتگی برای مدل‌های Gemini و Claude & GPT را در همه اکانت‌ها نمایش می‌دهد.',
        },
        {
          term: 'وضعیت قدیمی (Stale)',
          desc: 'اکانت‌های غیرفعال آخرین مقدار ثبت‌شده را نشان می‌دهند؛ عبارت Reset passed یعنی زمان ریست گذشته است.',
        },
      ],
    },
  },
  'account-history': {
    title: 'How to Use Quota History & Backups',
    items: [
      {
        term: '30-Day History',
        desc: 'Retains daily quota snapshots locally for up to 30 days for trend tracking.',
      },
      {
        term: 'Export & Import',
        desc: 'Export quota history as CSV/JSON, or back up and restore your saved account metadata.',
      },
    ],
    fa: {
      title: 'راهنمای تاریخچه ۳۰ روزه و پشتیبان‌گیری',
      items: [
        {
          term: 'تاریخچه ۳۰ روزه',
          desc: 'آمار روزانه سهمیه تا ۳۰ روز به صورت محلی نگهداری می‌شود.',
        },
        {
          term: 'خروجی و بازیابی (Export / Import)',
          desc: 'خروجی تاریخچه با فرمت CSV یا JSON و پشتیبان‌گیری یا بازیابی لیست اکانت‌ها.',
        },
      ],
    },
  },
  'diagnostics': {
    title: 'How to Use Runtime & Hub Diagnostics',
    items: [
      {
        term: 'Connection Info',
        desc: 'Shows the detected host editor, OS keyring backend, and active Antigravity Hub PID/port.',
      },
      {
        term: 'Recovery Actions',
        desc: 'Use Reconnect Hub, Restart Backend, or Inspect Bridge if quota or session telemetry stops updating.',
      },
    ],
    fa: {
      title: 'راهنمای عیب‌یابی و وضعیت هاب',
      items: [
        {
          term: 'اطلاعات اتصال',
          desc: 'ویرایشگر میزبان، وضعیت Keyring سیستم‌عامل و پورت/PID هاب فعال را نمایش می‌دهد.',
        },
        {
          term: 'ابزارهای بازیابی',
          desc: 'اگر اطلاعات سهمیه یا نشست‌ها بروزرسانی نشد، از Reconnect Hub یا Restart Backend استفاده کنید.',
        },
      ],
    },
  },
};

function renderHelpButton(helpId: string, title: string, isOpen: boolean): string {
  const activeCls = isOpen ? ' active' : '';
  return `<button class="help-btn${activeCls}" data-action="toggleHelp" data-help-id="${escapeHtml(helpId)}" title="How to read this section" aria-label="Help: ${escapeHtml(title)}">?</button>`;
}

function renderHelpBox(helpId: string, isOpen: boolean, helpLang: 'en' | 'fa' = 'en'): string {
  const def = SECTION_HELP[helpId];
  if (!def) return '';
  const isFa = helpLang === 'fa' && Boolean(def.fa);
  const loc = isFa && def.fa ? def.fa : def;
  const hiddenClass = isOpen ? '' : ' hidden';
  const rtlClass = isFa ? ' help-box-fa' : '';
  const dirAttr = isFa ? ' dir="rtl" lang="fa"' : '';
  const itemsHtml = loc.items
    .map(
      (item) => `
        <div class="help-item">
          <span class="help-term">${escapeHtml(item.term)}</span>
          <span class="help-desc">${escapeHtml(item.desc)}</span>
        </div>
      `,
    )
    .join('');

  return `
    <div id="help-box-${escapeHtml(helpId)}" class="help-box${rtlClass}${hiddenClass}"${dirAttr}>
      <div class="help-box-header">
        <div class="help-box-title">
          <span class="help-icon">💡</span>
          <span>${escapeHtml(loc.title)}</span>
        </div>
        <div class="help-box-actions">
          <button class="help-lang-btn" data-action="toggleHelpLang" title="${isFa ? 'Switch to English' : 'خواندن راهنما به فارسی'}" aria-label="Toggle help language">${isFa ? 'EN' : 'فارسی'}</button>
          <button class="help-close-btn" data-action="toggleHelp" data-help-id="${escapeHtml(helpId)}" title="Close help" aria-label="Close help">✕</button>
        </div>
      </div>
      <div class="help-grid">
        ${itemsHtml}
      </div>
    </div>
  `;
}

const PCT_WIDTH_CSS = Array.from({ length: 101 }, (_, i) => `.p-${i}{width:${i}%;}`).join('');

function clampPct(pct: number): number {
  if (!Number.isFinite(pct)) return 0;
  return Math.max(0, Math.min(100, Math.round(pct)));
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const ACCOUNT_AUTH_BADGE: Record<AccountAuthStatus, { label: string; cls: string }> = {
  active: { label: 'Active', cls: 'active-tag' },
  saved: { label: 'Saved', cls: 'saved' },
  needs_reauth: { label: 'Needs re-auth', cls: 'reauth' },
};

function accountDisplayLabel(account: ManagedAccount): string {
  return account.label && account.label.trim() !== '' ? account.label : account.email;
}

function renderActiveAccountBar(state: MonitorState): string {
  const view = resolveActiveAccountView(state);
  const switchBtn = '<button class="btn-ghost" data-action="switchAccount" title="Switch Account">Switch</button>';
  const saveBtn = '<button class="btn-ghost" data-action="saveCurrentAccount" title="Save the active Account credential to the vault">Save</button>';
  const signInBtn = '<button class="btn-ghost" data-action="addAccount" title="Sign in with the official Antigravity flow">Sign In</button>';

  if (view.kind === 'known') {
    const badge = ACCOUNT_AUTH_BADGE[view.status];
    return `
      <div class="account-bar">
        <span class="account-email" title="${escapeHtml(view.email)}">${escapeHtml(view.email)}</span>
        ${view.plan ? `<span class="badge plan">${escapeHtml(view.plan)}</span>` : ''}
        <span class="badge auth ${badge.cls}">${badge.label}</span>
        <span class="account-bar-actions">${switchBtn}${saveBtn}${signInBtn}</span>
      </div>
    `;
  }
  if (view.kind === 'unknown') {
    // A failed identity fetch buckets the quota under '__anonymous__': never present the
    // stale label as the Account.
    return `
      <div class="account-bar">
        <span class="account-email muted">Identity unknown</span>
        <span class="section-hint">Quota shown without Account attribution</span>
        <span class="account-bar-actions">${switchBtn}${saveBtn}${signInBtn}</span>
      </div>
    `;
  }
  return `
    <div class="account-bar">
      <span class="account-email muted">No Account signed in</span>
      <span class="account-bar-actions">${signInBtn}</span>
    </div>
  `;
}

function renderMatrixCell(snapshot: QuotaSnapshot | null | undefined, poolKey: 'gemini' | 'nonGoogle', window: 'fiveHour' | 'weekly'): string {
  const w: QuotaWindow | null = snapshot?.pools?.[poolKey]?.[window] ?? null;
  if (!snapshot || snapshot.status !== 'online' || !w) {
    return '<td class="muted">—</td>';
  }
  const resetDate = formatResetDateTime(w.resetTime);
  // Cells carry the same date + countdown as the Overview row, so a Quota Matrix cell is
  // self-explanatory without hovering.
  const countdown = formatResetCountdown(w.resetTime, w.isReady, w.isExhausted);
  const resetTitle = resetDate ? ` title="Next reset: ${escapeHtml(resetDate)} (${escapeHtml(countdown)})"` : '';
  const resetLine = resetDate ? `<div class="cell-reset">${escapeHtml(resetDate)}</div>` : '';
  // An inactive account whose reset time passed is stale: show the badge, never a
  // percentage (the cached value must not read as a live 100%).
  if (snapshot.isStale) {
    return `<td class="stale-cell"${resetTitle}><span class="badge stale-badge">Reset passed · stale</span>${resetLine}</td>`;
  }
  const sev = pctSeverityClass(w.remainingPct);
  const pct = formatRemainingPct(w);
  return `<td class="q-val ${sev}"${resetTitle}>${escapeHtml(pct)}${resetLine}</td>`;
}

function renderAccountsTabHtml(state: MonitorState, uiState: PanelUiState | undefined): string {
  const accounts = state.accounts ?? [];
  const search = (uiState?.accountSearch ?? '').toLowerCase();
  const groupFilter = uiState?.accountGroupFilter ?? '';
  const openHelpSet =
    uiState?.openHelpIds instanceof Set
      ? uiState.openHelpIds
      : new Set<string>(Array.isArray(uiState?.openHelpIds) ? uiState.openHelpIds : []);
  const isHelpOpen = (id: string): boolean => openHelpSet.has(id);
  const helpLang: 'en' | 'fa' = uiState?.helpLang === 'fa' ? 'fa' : 'en';
  const groups = Array.from(new Set(accounts.map((a) => a.group ?? '').filter((g) => g !== ''))).sort();
  const filtered = accounts.filter((a) => {
    if (groupFilter !== '' && (a.group ?? '') !== groupFilter) return false;
    if (search === '') return true;
    return a.email.includes(search) || (a.label ?? '').toLowerCase().includes(search);
  });
  const activeEmail = resolveActiveAccountView(state);
  const activeAccount = state.activeAccount ?? null;
  const isActiveEmail = (email: string): boolean =>
    activeAccount !== null && activeEmail.kind === 'known' && activeEmail.email === email;

  const matrixSnapshots = uiState?.matrixSnapshots ?? state.accountSnapshots ?? {};

  const savedRows = filtered
    .map((account) => {
      const isActive = isActiveEmail(account.email);
      // C3: `status` lives in shared globalState, so another window observing a
      // different Account can own the persisted 'active' flag. The row THIS window
      // observes wins; a foreign 'active' row renders as a plain saved Account.
      const displayStatus =
        account.status === 'needs_reauth'
          ? 'needs_reauth'
          : isActive
            ? 'active'
            : account.status === 'active'
              ? 'saved'
              : account.status;
      const badge = ACCOUNT_AUTH_BADGE[displayStatus];
      const emailAttr = escapeHtml(account.email);
      return `
        <tr>
          <td>
            <span class="acct-label" title="${escapeHtml(account.email)}">${escapeHtml(accountDisplayLabel(account))}</span>
            ${isActive ? '<span class="badge active-tag">Active</span>' : ''}
            <span class="badge auth ${badge.cls}">${badge.label}</span>
          </td>
          <td class="muted acct-email">${escapeHtml(account.email)}</td>
          <td class="muted">${escapeHtml(account.group ?? '')}</td>
          <td class="acct-actions">
            ${isActive ? '' : `<button class="btn-sm" data-action="switchAccount" data-email="${emailAttr}">Switch</button>`}
            <button class="btn-ghost" data-action="editAccount" data-email="${emailAttr}" data-field="label" title="Edit label">Label</button>
            <button class="btn-ghost" data-action="editAccount" data-email="${emailAttr}" data-field="group" title="Edit group">Group</button>
            <button class="btn-ghost" data-action="editAccount" data-email="${emailAttr}" data-field="colorTag" title="Edit color tag">Color</button>
            <button class="btn-ghost" data-action="reauthAccount" data-email="${emailAttr}" title="Official sign-out and sign-in">Re-auth</button>
            <button class="btn-ghost" data-action="removeAccount" data-email="${emailAttr}" title="Remove saved Account">Remove</button>
          </td>
        </tr>
      `;
    })
    .join('');

  const groupOptions = ['', ...groups]
    .map(
      (g) =>
        `<option value="${escapeHtml(g)}" ${g === groupFilter ? 'selected' : ''}>${g === '' ? 'All groups' : escapeHtml(g)}</option>`,
    )
    .join('');

  const savedAccountsHtml = `
    <div class="section-card">
      <div class="section-header">
        <div class="section-header-left"><h3>Saved Accounts</h3></div>
        ${renderHelpButton('saved-accounts', 'Saved Accounts', isHelpOpen('saved-accounts'))}
      </div>
      ${renderHelpBox('saved-accounts', isHelpOpen('saved-accounts'), helpLang)}
      <div class="acct-controls">
        <input class="acct-input" type="text" data-action="accountSearch" value="${escapeHtml(uiState?.accountSearch ?? '')}" placeholder="Search email or label..." aria-label="Search saved Accounts">
        <select class="acct-input" data-action="accountGroupFilter" aria-label="Filter by group">
          ${groupOptions}
        </select>
        <button class="btn-ghost" data-action="saveCurrentAccount" title="Capture the active Account credential into the vault">Save Current</button>
        <button class="btn-ghost" data-action="addAccount" title="Sign in with the official Antigravity flow">Sign In</button>
      </div>
      ${accounts.length === 0
        ? '<div class="empty-inline">No Accounts observed yet. Sign in to add one.</div>'
        : filtered.length === 0
          ? '<div class="empty-inline">No Accounts match the current filters.</div>'
          : `<div class="table-wrap"><table class="clean-table accounts-table">
              <thead><tr><th>Account</th><th>Email</th><th>Group</th><th>Actions</th></tr></thead>
              <tbody>${savedRows}</tbody>
            </table></div>`}
    </div>
  `;

  const matrixRows = accounts
    .map((account) => {
      const snap = matrixSnapshots[account.email] ?? null;
      return `
        <tr>
          <td><span>${escapeHtml(accountDisplayLabel(account))}</span>${isActiveEmail(account.email) ? ' <span class="badge active-tag">Active</span>' : ''}<div class="muted acct-email-sm">${escapeHtml(account.email)}</div></td>
          ${renderMatrixCell(snap, 'gemini', 'fiveHour')}
          ${renderMatrixCell(snap, 'gemini', 'weekly')}
          ${renderMatrixCell(snap, 'nonGoogle', 'fiveHour')}
          ${renderMatrixCell(snap, 'nonGoogle', 'weekly')}
        </tr>
      `;
    })
    .join('');

  const matrixHtml = `
    <div class="section-card">
      <div class="section-header">
        <div class="section-header-left"><h3>Multi-Account Quota Matrix</h3><span class="section-hint">5h / weekly remaining per Account</span></div>
        ${renderHelpButton('quota-matrix', 'Multi-Account Quota Matrix', isHelpOpen('quota-matrix'))}
      </div>
      ${renderHelpBox('quota-matrix', isHelpOpen('quota-matrix'), helpLang)}
      ${accounts.length === 0
        ? '<div class="empty-inline">No Accounts to compare yet.</div>'
        : `<div class="table-wrap"><table class="clean-table matrix-table">
            <thead><tr><th>Account</th><th>Gemini 5h</th><th>Gemini Weekly</th><th>Claude &amp; GPT 5h</th><th>Claude &amp; GPT Weekly</th></tr></thead>
            <tbody>${matrixRows}</tbody>
          </table></div>`}
    </div>
  `;

  const historyCount = state.accountHistory?.length ?? 0;
  const historyHtml = `
    <div class="section-card">
      <div class="section-header">
        <div class="section-header-left"><h3>30-Day Quota History &amp; Backups</h3><span class="section-hint">${historyCount} daily record${historyCount === 1 ? '' : 's'} retained</span></div>
        ${renderHelpButton('account-history', 'Quota History & Backups', isHelpOpen('account-history'))}
      </div>
      ${renderHelpBox('account-history', isHelpOpen('account-history'), helpLang)}
      <div class="acct-controls">
        <button class="btn-ghost" data-action="exportHistory" data-format="csv">Export CSV</button>
        <button class="btn-ghost" data-action="exportHistory" data-format="json">Export JSON</button>
        <button class="btn-ghost" data-action="exportAccounts">Export Accounts</button>
        <button class="btn-ghost" data-action="importAccounts">Import Accounts</button>
      </div>
    </div>
  `;

  const d = state.diagnostics;
  const diagnosticsHtml = `
    <div class="section-card">
      <div class="section-header">
        <div class="section-header-left"><h3>Runtime &amp; Hub Diagnostics</h3></div>
        ${renderHelpButton('diagnostics', 'Runtime & Hub Diagnostics', isHelpOpen('diagnostics'))}
      </div>
      ${renderHelpBox('diagnostics', isHelpOpen('diagnostics'), helpLang)}
      <div class="diag-grid">
        <div class="diag-row"><span class="diag-key">Editor</span><span>${escapeHtml(d?.hostEditor ?? 'unknown')}</span></div>
        <div class="diag-row"><span class="diag-key">OS</span><span>${escapeHtml(d?.platform ?? 'unknown')}</span></div>
        <div class="diag-row"><span class="diag-key">Keyring backend</span><span>${escapeHtml(d?.osKeyringSupported ? (d?.osKeyringBackend ?? 'none') : 'unsupported')}</span></div>
        <div class="diag-row"><span class="diag-key">Hub PID</span><span>${d?.hubPid != null ? escapeHtml(String(d.hubPid)) : '—'}</span></div>
        <div class="diag-row"><span class="diag-key">Hub port</span><span>${d?.hubPort != null ? escapeHtml(String(d.hubPort)) : '—'}${d?.hubSource ? ` <span class="muted">(${escapeHtml(d.hubSource)})</span>` : ''}</span></div>
      </div>
      <div class="acct-controls">
        <button class="btn-ghost" data-action="reconnectHub">Reconnect Hub</button>
        <button class="btn-ghost" data-action="restartBackend">Restart Backend</button>
        <button class="btn-ghost" data-action="inspectBridge">Inspect Bridge</button>
      </div>
    </div>
  `;

  return `${savedAccountsHtml}${matrixHtml}${historyHtml}${diagnosticsHtml}`;
}

function findNodeById(roots: SessionNode[], unattached: SessionNode[], id: string): SessionNode | null {
  function search(nodes: SessionNode[]): SessionNode | null {
    for (const node of nodes) {
      if (node.id === id) return node;
      const childMatch = search(node.children);
      if (childMatch) return childMatch;
    }
    return null;
  }
  return search(roots) || search(unattached);
}

function hasDescendant(node: SessionNode, targetId: string): boolean {
  if (node.id === targetId) return true;
  for (const child of node.children) {
    if (hasDescendant(child, targetId)) return true;
  }
  return false;
}

function pctSeverityClass(remainingPct: number): string {
  if (remainingPct <= 0) return 'err';
  if (remainingPct <= 20) return 'warn';
  return 'ok';
}

function ctxSeverityClass(usedPct: number): string {
  if (usedPct >= 90) return 'err';
  if (usedPct >= 75) return 'warn';
  return 'ok';
}

function ctxMeterTierClass(usedPct: number): string {
  if (usedPct >= 90) return 'tier-crit';
  if (usedPct >= 75) return 'tier-warn';
  if (usedPct >= 50) return 'tier-mid';
  return 'tier-low';
}

function renderContextMeter(used: number, limit: number, rawPct: number): string {
  const pct = clampPct(rawPct);
  const tier = ctxMeterTierClass(pct);
  const label = `${formatCompactTokens(used)}/${formatCompactTokens(limit)} (${pct}%)`;
  return `<div class="ctx-meter ${tier}" title="${escapeHtml(label)}"><div class="ctx-meter-fill ${tier} p-${pct}"></div><span class="ctx-meter-text">${escapeHtml(label)}</span></div>`;
}

function renderQuotaWindowRow(label: string, w: QuotaWindow | null): string {
  if (!w) {
    return `
      <div class="q-row muted">
        <span class="q-label">${escapeHtml(label)}</span>
        <span class="q-empty">—</span>
      </div>
    `;
  }
  const pct = clampPct(w.remainingPct);
  const sev = pctSeverityClass(w.remainingPct);
  const pctLabel = formatRemainingPct(w);
  const countdown = formatResetCountdown(w.resetTime, w.isReady, w.isExhausted);
  const resetDateStr = formatResetDateTime(w.resetTime);
  const resetTitle = resetDateStr ? `Next reset: ${resetDateStr} (${countdown})` : countdown;
  const countdownAttrs = w.resetTime
    ? ` data-reset-at="${escapeHtml(w.resetTime)}" data-ready="${w.isReady ? '1' : '0'}" data-exhausted="${w.isExhausted ? '1' : '0'}"`
    : '';
  return `
    <div class="q-row" title="${escapeHtml(resetTitle)}">
      <div class="q-row-top">
        <span class="q-label">${escapeHtml(label)}</span>
        <span class="q-val ${sev}">${escapeHtml(pctLabel)} <span class="countdown"${countdownAttrs}>(${escapeHtml(countdown)})</span></span>
      </div>
      <div class="bar-track"><div class="bar-fill ${sev} p-${pct}"></div></div>
      ${resetDateStr ? `<div class="q-reset-time"><span class="q-reset-label">Next reset</span><span class="q-reset-val">${escapeHtml(resetDateStr)}</span></div>` : ''}
    </div>
  `;
}

function renderQuotaCard(pool: QuotaPool | undefined, fallbackTitle: string): string {
  const title = pool?.displayName || fallbackTitle;
  return `
    <div class="quota-card">
      <div class="quota-card-title">${escapeHtml(title)}</div>
      ${renderQuotaWindowRow('5-Hour', pool?.fiveHour ?? null)}
      ${renderQuotaWindowRow('Weekly', pool?.weekly ?? null)}
    </div>
  `;
}

// Shortcut: fixed preview size, no per-list config; make it a setting if users ask.
const LIST_PREVIEW_LIMIT = 5;

function renderSvgChart(calls: CallUsagePoint[]): string {
  if (calls.length === 0) {
    return '<div class="empty-chart">No call telemetry recorded</div>';
  }

  const width = 500;
  const height = 160;
  const padLeft = 45;
  const padRight = 15;
  const padTop = 20;
  const padBottom = 25;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;

  const maxVal = Math.max(
    ...calls.map((c) => Math.max(c.effectiveContext, c.contextLimit > 0 ? c.contextLimit : 256_000)),
    256_000,
  );

  const getX = (i: number) => {
    if (calls.length === 1) return padLeft + chartW / 2;
    return padLeft + (i / (calls.length - 1)) * chartW;
  };

  const getY = (val: number) => {
    const clamped = Math.max(0, Math.min(val, maxVal));
    return padTop + (1 - clamped / maxVal) * chartH;
  };

  const points = calls.map((c, i) => ({ x: getX(i), y: getY(c.effectiveContext) }));
  const lineD = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaD = `${lineD} L ${points[points.length - 1].x.toFixed(1)} ${(padTop + chartH).toFixed(1)} L ${points[0].x.toFixed(1)} ${(padTop + chartH).toFixed(1)} Z`;

  const compactionsSvg = calls
    .map((c, i) => {
      if (!c.isCompacted && c.compactedFromStep === null) return '';
      const x = getX(i);
      const stepText = c.compactedFromStep !== null ? `Step ${c.compactedFromStep}` : 'Compaction';
      return `
        <line x1="${x.toFixed(1)}" y1="${padTop}" x2="${x.toFixed(1)}" y2="${(padTop + chartH).toFixed(1)}"
          stroke="var(--warn)" stroke-dasharray="3,3" stroke-width="1.5" />
        <text x="${x.toFixed(1)}" y="${padTop - 5}" fill="var(--warn)"
          font-size="9" text-anchor="middle">Compaction (${stepText})</text>
      `;
    })
    .join('');

  const dotsSvg = points
    .map((p, i) => {
      const c = calls[i];
      return `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3" fill="var(--accent)">
        <title>Call #${c.idx} (Step ${c.stepIndices.join(',')}): ${formatCompactTokens(c.effectiveContext)} / ${formatCompactTokens(c.contextLimit)}</title>
      </circle>`;
    })
    .join('');

  const yLabels = [0, 0.5, 1]
    .map((frac) => {
      const yVal = frac * maxVal;
      const yPos = padTop + (1 - frac) * chartH;
      return `
      <line x1="${padLeft}" y1="${yPos.toFixed(1)}" x2="${(padLeft + chartW).toFixed(1)}" y2="${yPos.toFixed(1)}" stroke="var(--border)" stroke-width="0.5" stroke-dasharray="2,2" />
      <text x="${padLeft - 5}" y="${(yPos + 3).toFixed(1)}" fill="var(--muted-fg)" font-size="9" text-anchor="end">${formatCompactTokens(yVal)}</text>
    `;
    })
    .join('');

  return `
    <svg viewBox="0 0 ${width} ${height}" class="chart-svg" preserveAspectRatio="none">
      <defs>
        <linearGradient id="areaGradient" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.28" />
          <stop offset="100%" stop-color="var(--accent)" stop-opacity="0.02" />
        </linearGradient>
      </defs>
      ${yLabels}
      <path d="${areaD}" fill="url(#areaGradient)" />
      <path d="${lineD}" fill="none" stroke="var(--accent)" stroke-width="2" />
      ${compactionsSvg}
      ${dotsSvg}
      <text x="${padLeft}" y="${height - 5}" fill="var(--muted-fg)" font-size="9">Call #${calls[0].idx}</text>
      <text x="${(padLeft + chartW).toFixed(1)}" y="${height - 5}" fill="var(--muted-fg)" font-size="9" text-anchor="end">Call #${calls[calls.length - 1].idx}</text>
    </svg>
  `;
}

function collectDescendants(node: SessionNode, depth = 1): Array<{ node: SessionNode; depth: number }> {
  const out: Array<{ node: SessionNode; depth: number }> = [];
  for (const child of node.children) {
    out.push({ node: child, depth });
    out.push(...collectDescendants(child, depth + 1));
  }
  return out;
}

function nodeStatusLabel(node: SessionNode): { text: string; cls: string } {
  if (node.killed) return { text: 'Killed', cls: 'muted' };
  if (node.rolledUp.isRunning || node.own.isRunning) return { text: 'Running', cls: 'running' };
  return { text: 'Idle', cls: 'idle' };
}

export function renderBottomPanelBodyHtml(state: MonitorState, uiState?: PanelUiState): string {
  const activeTab: PanelTabId =
    uiState?.activeTab === 'details' || uiState?.activeTab === 'accounts' ? uiState.activeTab : 'overview';
  const expandedSet =
    uiState?.expandedIds instanceof Set
      ? uiState.expandedIds
      : new Set<string>(Array.isArray(uiState?.expandedIds) ? uiState.expandedIds : []);
  const breakdownOpen = uiState?.breakdownOpen === true;
  const openHelpSet =
    uiState?.openHelpIds instanceof Set
      ? uiState.openHelpIds
      : new Set<string>(Array.isArray(uiState?.openHelpIds) ? uiState.openHelpIds : []);
  const isHelpOpen = (id: string): boolean => openHelpSet.has(id);
  const helpLang: 'en' | 'fa' = uiState?.helpLang === 'fa' ? 'fa' : 'en';
  const expandedListSet =
    uiState?.expandedLists instanceof Set
      ? uiState.expandedLists
      : new Set<string>(Array.isArray(uiState?.expandedLists) ? uiState.expandedLists : []);

  const layout: PanelLayoutState = uiState?.layout ?? {
    tabOrder: ['overview', 'details'],
    sectionOrder: {
      overview: ['quota', 'sessions', 'unattached'],
      details: ['sessionSummary', 'breakdown', 'subagents', 'contextChart'],
    },
    collapsedTabs: [],
    collapsedSections: [],
  };
  const collapsedTabs = new Set<PanelTabId>(layout.collapsedTabs);
  const collapsedSections = new Set<PanelSectionId>(layout.collapsedSections);

  const renderSectionWindow = (opts: {
    id: PanelSectionId;
    tab: PanelTabId;
    title: string;
    hint?: string;
    helpId?: string;
    extraClass?: string;
    bodyHtml: string;
  }): string => {
    const isCollapsed = collapsedSections.has(opts.id);
    const helpBtn = opts.helpId ? renderHelpButton(opts.helpId, opts.title, isHelpOpen(opts.helpId)) : '';
    const helpBox = opts.helpId && !isCollapsed ? renderHelpBox(opts.helpId, isHelpOpen(opts.helpId), helpLang) : '';
    return `
      <div class="section-card ${opts.extraClass ?? ''} ${isCollapsed ? 'is-collapsed' : ''}" data-section-id="${opts.id}" data-tab-id="${opts.tab}" data-drag-type="section" draggable="true">
        <div class="section-header">
          <div class="section-header-left">
            <span class="drag-grip" title="Drag to reorder">⋮⋮</span>
            <button class="collapse-btn" data-action="toggleSectionCollapse" data-section-id="${opts.id}" aria-expanded="${!isCollapsed}" title="${isCollapsed ? 'Expand' : 'Collapse'}">${isCollapsed ? '▸' : '▾'}</button>
            <h3>${opts.title}</h3>
            ${opts.hint ? `<span class="section-hint">${opts.hint}</span>` : ''}
          </div>
          ${helpBtn}
        </div>
        ${helpBox}
        ${isCollapsed ? '' : `<div class="section-body">${opts.bodyHtml}</div>`}
      </div>
    `;
  };

  // Resolve selected session
  let selected = state.selectedSession;
  if (!selected && state.selectedSessionId) {
    selected = findNodeById(state.roots, state.unattachedSubagents, state.selectedSessionId);
  }
  if (!selected) {
    selected = state.activeSession;
  }
  if (!selected && state.roots.length > 0) {
    selected = state.roots[0];
  }

  // Filter roots according to scope
  const isCurrentScope = state.scope === 'current';
  let roots = isCurrentScope ? state.roots.filter((r) => r.matchesWorkspace) : [...state.roots];
  if (isCurrentScope && state.pinnedSessionId !== null && !state.pinMissing) {
    const pinnedRoot = state.roots.find((r) => hasDescendant(r, state.pinnedSessionId!));
    if (pinnedRoot && !roots.some((r) => r.id === pinnedRoot.id)) {
      roots.unshift(pinnedRoot);
    }
  }

  const unattached = isCurrentScope
    ? state.unattachedSubagents.filter(
        (u) => u.matchesWorkspace || u.id === state.pinnedSessionId || u.workspaceUris.length === 0,
      )
    : state.unattachedSubagents;

  function renderSessionRows(nodes: SessionNode[], depth = 0): string {
    return nodes
      .map((node) => {
        const isSelected = selected ? node.id === selected.id : false;
        const isActive = state.activeSession ? node.id === state.activeSession.id : false;
        const isPinned = node.id === state.pinnedSessionId;
        const isExpanded = expandedSet.has(node.id);
        const hasChildren = node.children.length > 0;
        const st = nodeStatusLabel(node);

        const role = node.subagentRole || node.agentName;
        const roleBadge = role ? `<span class="badge role">${escapeHtml(role)}</span>` : '';
        const modelLabel = node.model && node.model !== 'unknown' ? node.model : 'Unknown';
        const titleText = escapeHtml(node.title || node.preview || (node.isSubagent ? 'Subagent' : 'Untitled'));

        const expandBtn = hasChildren
          ? `<button class="btn-ghost expand-btn" data-action="toggleExpand" data-session-id="${escapeHtml(node.id)}" title="${isExpanded ? 'Collapse subagents' : 'Show subagents'}">
               ${isExpanded ? '▾' : '▸'} ${node.subagentCount} sub
             </button>`
          : '<span class="expand-spacer"></span>';

        const childHtml = hasChildren && isExpanded ? renderSessionRows(node.children, depth + 1) : '';

        return `
          <div class="session-row-wrap depth-${Math.min(depth, 3)}">
            <div class="session-row ${isSelected ? 'selected' : ''}" data-action="selectSession" data-session-id="${escapeHtml(node.id)}">
              <div class="session-main">
                ${depth === 0 ? expandBtn : '<span class="sub-arrow">↳</span>'}
                <span class="dot ${st.cls}" title="${st.text}"></span>
                ${roleBadge}
                <span class="session-title" title="${titleText}">${titleText}</span>
                ${isActive ? '<span class="badge active-tag">Active</span>' : ''}
                ${isPinned ? '<span class="badge pinned">Pinned</span>' : ''}
              </div>
              <div class="session-right">
                <span class="model-pill" title="${escapeHtml(modelLabel)}">${escapeHtml(modelLabel)}</span>
                ${renderContextMeter(node.contextUsed, node.contextLimit, node.contextPct)}
                <button class="btn-ghost" data-action="${isPinned ? 'unpinSession' : 'pinSession'}" data-session-id="${escapeHtml(node.id)}" title="${isPinned ? 'Unpin' : 'Pin to Status Bar'}">
                  ${isPinned ? 'Unpin' : 'Pin'}
                </button>
              </div>
            </div>
            ${childHtml}
          </div>
        `;
      })
      .join('');
  }

  function renderCappedList(nodes: SessionNode[], listKey: 'sessions' | 'unattached', depth = 0): string {
    const isExpanded = expandedListSet.has(listKey);
    // A pinned or active row that falls outside the newest N must stay visible: a pin that
    // silently vanishes from the preview reads as a bug.
    const pinned = nodes.filter((n) => n.id === state.pinnedSessionId || n.id === (state.activeSession?.id ?? ''));
    const recent = nodes.slice(0, LIST_PREVIEW_LIMIT);
    const kept = [...recent, ...pinned.filter((n) => !recent.includes(n))];
    const visible = isExpanded ? nodes : kept;
    const rowsHtml = renderSessionRows(visible, depth);
    if (nodes.length <= LIST_PREVIEW_LIMIT) return rowsHtml;
    const label = isExpanded ? 'Less' : escapeHtml(`More (${nodes.length})`);
    return `${rowsHtml}<button class="btn-ghost list-toggle" data-action="toggleListExpand" data-list="${listKey}">${label}</button>`;
  }

  const sessionsHtml =
    roots.length > 0
      ? renderCappedList(roots, 'sessions')
      : '<div class="empty-inline">No sessions match the current workspace scope.</div>';

  // Quota Overview Section
  const quota = state.quota;
  // "online with numbers to render" — a stale snapshot still has real numbers worth showing.
  const quotaOnline = quota.status === 'online';
  const quotaBadge = quota.isStale ? 'Stale' : quotaOnline ? 'Online' : escapeHtml(quota.status);
  const quotaBadgeStyle = quota.isStale ? 'warn' : quotaOnline ? 'online' : 'offline';

  const quotaContentHtml = quotaOnline
    ? `
      ${quota.isStale ? `<div class="section-hint">Stale — last successful fetch ${escapeHtml(formatStaleSince(quota.fetchedAt))}</div>` : ''}
      <div class="quota-grid">
        ${renderQuotaCard(quota.pools.gemini, 'Gemini Models')}
        ${renderQuotaCard(quota.pools.nonGoogle, 'Claude & GPT')}
      </div>
    `
    : `<div class="empty-inline">Quota telemetry is currently ${escapeHtml(quota.status)}.</div>`;

  const quotaSectionHtml = `
    <div class="section-card quota-pools-section">
      <div class="section-header">
        <div class="section-header-left">
          <h3>5-Hour / Weekly Quota Pools</h3>
          <span class="section-hint">Rolling allowances &amp; reset countdowns</span>
        </div>
        ${renderHelpButton('quota-pools', 'Quota Pools', isHelpOpen('quota-pools'))}
      </div>
      ${renderHelpBox('quota-pools', isHelpOpen('quota-pools'), helpLang)}
      ${quotaContentHtml}
    </div>
  `;

  // Details Tab Content
  let detailsHtml = '<div class="section-card empty-inline">Select a session from Overview to inspect details.</div>';
  if (selected) {
    const isPinned = selected.id === state.pinnedSessionId;
    const st = nodeStatusLabel(selected);
    const modelLabel = selected.model && selected.model !== 'unknown' ? selected.model : 'Unknown';
    const ctxPct = clampPct(selected.contextPct);
    const ctxSev = ctxSeverityClass(ctxPct);

    const latestCall = selected.calls.length > 0 ? selected.calls[selected.calls.length - 1] : null;
    const tokenGroupsHtml =
      latestCall?.tokenBreakdownGroups && latestCall.tokenBreakdownGroups.length > 0
        ? `
          <div class="token-groups">
            <div class="token-groups-title">Latest Call Breakdown</div>
            <div class="token-groups-pills">
              ${latestCall.tokenBreakdownGroups
                .map(
                  (g) =>
                    `<span class="pill">${escapeHtml(g.name)}: <strong>${formatCompactTokens(g.tokens)}</strong></span>`,
                )
                .join('')}
            </div>
          </div>
        `
        : '';

    const descendants = collectDescendants(selected);
    const subagentsSectionHtml =
      descendants.length > 0
        ? `
          <div class="section-card">
            <div class="section-header">
              <div class="section-header-left">
                <h3>Subagents (${descendants.length})</h3>
                <span class="section-hint">${selected.runningSubagentCount} running</span>
              </div>
              ${renderHelpButton('subagents', 'Subagents', isHelpOpen('subagents'))}
            </div>
            ${renderHelpBox('subagents', isHelpOpen('subagents'), helpLang)}
            <div class="table-wrap">
              <table class="clean-table">
                <thead>
                  <tr>
                    <th>Subagent</th>
                    <th>Model</th>
                    <th>Status</th>
                    <th>Context</th>
                    <th>Tokens (Fresh / Out)</th>
                  </tr>
                </thead>
                <tbody>
                  ${descendants
                    .map(({ node: sub, depth }) => {
                      const subSt = nodeStatusLabel(sub);
                      const subModel = sub.model && sub.model !== 'unknown' ? sub.model : 'Unknown';
                      const subRole = sub.subagentRole || sub.agentName;
                      const subTitle = sub.title || sub.preview || 'Subagent';
                      return `
                        <tr class="clickable-row" data-action="selectSession" data-session-id="${escapeHtml(sub.id)}">
                          <td class="sub-depth-${Math.min(depth, 3)}">
                            ${subRole ? `<span class="badge role">${escapeHtml(subRole)}</span> ` : ''}
                            <span>${escapeHtml(subTitle)}</span>
                          </td>
                          <td><span class="model-pill">${escapeHtml(subModel)}</span></td>
                          <td><span class="status-pill ${subSt.cls}">${subSt.text}</span></td>
                          <td>${renderContextMeter(sub.contextUsed, sub.contextLimit, sub.contextPct)}</td>
                          <td>${formatCompactTokens(sub.own.fresh)} / ${formatCompactTokens(sub.own.output)}</td>
                        </tr>
                      `;
                    })
                    .join('')}
                </tbody>
              </table>
            </div>
          </div>
        `
        : '';

    const chartHtml = renderSvgChart(selected.calls);

    detailsHtml = `
      <div class="detail-top-card">
        <div class="detail-header-row">
          <div class="detail-header-left">
            <button class="btn-ghost" data-action="switchTab" data-tab="overview">← Overview</button>
            <h2 class="detail-title">${escapeHtml(selected.title || 'Untitled')}</h2>
          </div>
          <div class="detail-header-right">
            ${renderHelpButton('session-kpis', 'Session Metrics', isHelpOpen('session-kpis'))}
            <button class="btn" data-action="${isPinned ? 'unpinSession' : 'pinSession'}" data-session-id="${escapeHtml(selected.id)}">
              ${isPinned ? 'Unpin' : 'Pin to Status Bar'}
            </button>
          </div>
        </div>
        <div class="detail-meta-row">
          <span class="model-pill">${escapeHtml(modelLabel)}</span>
          <span class="status-pill ${st.cls}">${st.text}</span>
          ${selected.subagentCount > 0 ? `<span class="muted">${selected.subagentCount} subagents (${selected.runningSubagentCount} running)</span>` : ''}
        </div>
      </div>
      ${renderHelpBox('session-kpis', isHelpOpen('session-kpis'), helpLang)}

      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">Context Window</div>
          <div class="kpi-value ${ctxSev}">${formatCompactTokens(selected.contextUsed)} <span class="muted">/ ${formatCompactTokens(selected.contextLimit)} (${ctxPct}%)</span></div>
          <div class="bar-track"><div class="bar-fill ${ctxSev} p-${ctxPct}"></div></div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Rolled-up Usage</div>
          <div class="kpi-value">${formatCompactTokens(selected.rolledUp.fresh)} <span class="muted">fresh</span></div>
          <div class="kpi-sub">Cache ${formatCompactTokens(selected.rolledUp.cacheRead)} · Out ${formatCompactTokens(selected.rolledUp.output)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Cache Efficiency</div>
          <div class="kpi-value">${selected.cacheVolumePct.toFixed(1)}% <span class="muted">vol</span></div>
          <div class="kpi-sub">Call hit rate: ${selected.callHitPct.toFixed(1)}%</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Activity</div>
          <div class="kpi-value">${selected.rolledUp.calls} <span class="muted">calls</span></div>
          <div class="kpi-sub">${selected.rolledUp.compactions} compactions</div>
        </div>
      </div>

      <details class="breakdown-details"${breakdownOpen ? ' open' : ''}>
        <summary data-action="toggleBreakdown">
          <span>Own (Parent) vs Rolled-up Breakdown</span>
          ${renderHelpButton('breakdown', 'Token Breakdown', isHelpOpen('breakdown'))}
        </summary>
        ${renderHelpBox('breakdown', isHelpOpen('breakdown'), helpLang)}
        <div class="table-wrap">
          <table class="clean-table">
            <thead>
              <tr>
                <th>Metric</th>
                <th>Own (Parent)</th>
                <th>Rolled-up (Total)</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Fresh Tokens</td>
                <td>${formatCompactTokens(selected.own.fresh)}</td>
                <td>${formatCompactTokens(selected.rolledUp.fresh)}</td>
              </tr>
              <tr>
                <td>Cache Read Tokens</td>
                <td>${formatCompactTokens(selected.own.cacheRead)}</td>
                <td>${formatCompactTokens(selected.rolledUp.cacheRead)}</td>
              </tr>
              <tr>
                <td>Output Tokens</td>
                <td>${formatCompactTokens(selected.own.output)} (T: ${formatCompactTokens(selected.own.thinking)}, R: ${formatCompactTokens(selected.own.response)})</td>
                <td>${formatCompactTokens(selected.rolledUp.output)} (T: ${formatCompactTokens(selected.rolledUp.thinking)}, R: ${formatCompactTokens(selected.rolledUp.response)})</td>
              </tr>
              <tr>
                <td>Cache Volume %</td>
                <td>${selected.ownCacheVolumePct.toFixed(1)}%</td>
                <td>${selected.cacheVolumePct.toFixed(1)}%</td>
              </tr>
              <tr>
                <td>Call Hit %</td>
                <td>${selected.ownCallHitPct.toFixed(1)}%</td>
                <td>${selected.callHitPct.toFixed(1)}%</td>
              </tr>
              <tr>
                <td>Calls / Compactions</td>
                <td>${selected.own.calls} / ${selected.own.compactions}</td>
                <td>${selected.rolledUp.calls} / ${selected.rolledUp.compactions}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </details>

      ${subagentsSectionHtml}

      <div class="section-card">
        <div class="section-header">
          <div class="section-header-left">
            <h3>Context Growth &amp; Compactions</h3>
            <span class="section-hint">${selected.calls.length} own calls</span>
          </div>
          ${renderHelpButton('context-growth', 'Context Growth', isHelpOpen('context-growth'))}
        </div>
        ${renderHelpBox('context-growth', isHelpOpen('context-growth'), helpLang)}
        ${chartHtml}
        ${tokenGroupsHtml}
      </div>
    `;
  }

  const pinMissingBanner = state.pinMissing
    ? `
      <div class="alert-banner warning">
        <span>⚠️ Pinned session is missing or deleted.</span>
        <button class="btn-sm" data-action="unpinSession">Unpin</button>
      </div>
    `
    : '';

  const overviewSectionMap: Record<OverviewSectionId, string> = {
    quota: renderSectionWindow({
      id: 'quota',
      tab: 'overview',
      title: '5-Hour / Weekly Quota Pools',
      hint: 'Rolling allowances &amp; reset countdowns',
      helpId: 'quota-pools',
      extraClass: 'quota-pools-section',
      bodyHtml: quotaContentHtml,
    }),
    sessions: renderSectionWindow({
      id: 'sessions',
      tab: 'overview',
      title: `Sessions (${roots.length})`,
      hint: 'Click a session for details',
      helpId: 'sessions',
      bodyHtml: `<div class="session-list">${sessionsHtml}</div>`,
    }),
    unattached:
      unattached.length > 0
        ? renderSectionWindow({
            id: 'unattached',
            tab: 'overview',
            title: `Unattached Subagents (${unattached.length})`,
            hint: 'Subagents without a detected parent',
            helpId: 'unattached',
            bodyHtml: `<div class="session-list">${renderCappedList(unattached, 'unattached', 1)}</div>`,
          })
        : '',
  };

  const overviewBodyHtml = layout.sectionOrder.overview.map((id) => overviewSectionMap[id] ?? '').join('');

  const tabsHtml = layout.tabOrder
    .map((tabId) => {
      const isTabCollapsed = collapsedTabs.has(tabId);
      const label =
        tabId === 'overview'
          ? 'Overview'
          : tabId === 'accounts'
            ? 'Accounts'
            : `Details${selected ? ` · ${escapeHtml((selected.title || 'Session').slice(0, 22))}` : ''}`;
      return `
        <div class="tab-item ${activeTab === tabId ? 'active' : ''} ${isTabCollapsed ? 'is-collapsed' : ''}" data-tab-id="${tabId}" data-drag-type="tab" draggable="true">
          <button class="tab-collapse-btn" data-action="toggleTabCollapse" data-tab-id="${tabId}" aria-expanded="${!isTabCollapsed}" title="${isTabCollapsed ? 'Expand tab' : 'Collapse tab'}">${isTabCollapsed ? '▸' : '▾'}</button>
          <button class="tab-btn ${activeTab === tabId ? 'active' : ''}" data-action="switchTab" data-tab="${tabId}">${label}</button>
        </div>
      `;
    })
    .join('');

  const overviewCollapsed = collapsedTabs.has('overview');
  const detailsCollapsed = collapsedTabs.has('details');
  const accountsCollapsed = collapsedTabs.has('accounts');
  const accountsBodyHtml = renderAccountsTabHtml(state, uiState);
  const activeTabHelpId = `tab-${activeTab}`;

  return `
  <div class="top-bar">
    <div class="tab-group" data-drag-container="tabs">
      ${tabsHtml}
    </div>
    <div class="top-actions">
      <button class="btn-ghost" data-action="toggleScope">
        ${isCurrentScope ? 'Scope: Current Workspace' : 'Scope: All Workspaces'}
      </button>
      <span class="status-indicator ${quotaBadgeStyle}">● ${quotaBadge}</span>
      <button class="btn-sm" data-action="refresh">Refresh</button>
      ${renderHelpButton(activeTabHelpId, `${activeTab} tab`, isHelpOpen(activeTabHelpId))}
      <button class="btn-ghost" data-action="openSettings" title="Extension settings" aria-label="Extension settings">⚙</button>
    </div>
  </div>

  ${pinMissingBanner}

  <div class="tab-view ${activeTab === 'overview' && !overviewCollapsed ? '' : 'hidden'}" data-tab-view="overview" data-drag-container="overview">
    ${renderHelpBox('tab-overview', isHelpOpen('tab-overview'), helpLang)}
    ${renderActiveAccountBar(state)}
    ${overviewBodyHtml}
  </div>

  <div class="tab-view ${activeTab === 'details' && !detailsCollapsed ? '' : 'hidden'}" data-tab-view="details" data-drag-container="details">
    ${renderHelpBox('tab-details', isHelpOpen('tab-details'), helpLang)}
    ${detailsHtml}
  </div>

  <div class="tab-view ${activeTab === 'accounts' && !accountsCollapsed ? '' : 'hidden'}" data-tab-view="accounts">
    ${renderHelpBox('tab-accounts', isHelpOpen('tab-accounts'), helpLang)}
    ${accountsBodyHtml}
  </div>
`;
}

export function renderBottomPanelHtml(
  state: MonitorState,
  nonce: string,
  cspSource: string,
  uiState?: PanelUiState,
): string {
  const bodyHtml = renderBottomPanelBodyHtml(state, uiState);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource} 'nonce-${nonce}'; script-src 'nonce-${nonce}'; img-src ${cspSource} data:;">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Antigravity Session Monitor</title>
  <style nonce="${nonce}">
    :root {
      --bg: var(--vscode-editor-background, #1e1e1e);
      --card-bg: var(--vscode-sideBar-background, rgba(255, 255, 255, 0.03));
      --fg: var(--vscode-editor-foreground, #cccccc);
      --muted-fg: var(--vscode-descriptionForeground, #8b949e);
      --border: var(--vscode-panel-border, rgba(255, 255, 255, 0.1));
      --accent: var(--vscode-charts-blue, #3794ff);
      --warn: var(--vscode-editorWarning-foreground, #cca700);
      --err: var(--vscode-editorError-foreground, #f14c4c);
      --ok: var(--vscode-testing-iconPassed, #73c991);
      --btn-bg: var(--vscode-button-background, #0e639c);
      --btn-fg: var(--vscode-button-foreground, #ffffff);
      --hover-bg: var(--vscode-list-hoverBackground, rgba(255, 255, 255, 0.06));
      --select-bg: var(--vscode-list-activeSelectionBackground, rgba(55, 148, 255, 0.16));
    }
    * { box-sizing: border-box; }
    ${PCT_WIDTH_CSS}
    .depth-0 { padding-left: 0; }
    .depth-1 { padding-left: 18px; }
    .depth-2 { padding-left: 36px; }
    .depth-3 { padding-left: 54px; }
    .sub-depth-0, .sub-depth-1 { padding-left: 8px; }
    .sub-depth-2 { padding-left: 22px; }
    .sub-depth-3 { padding-left: 36px; }
    body {
      margin: 0;
      padding: 10px 12px;
      font-family: var(--vscode-font-family, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif);
      font-size: var(--vscode-font-size, 12px);
      background: var(--bg);
      color: var(--fg);
      line-height: 1.4;
    }
    .hidden { display: none !important; }
    .muted { color: var(--muted-fg); }

    .top-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 10px;
      padding-bottom: 8px;
      border-bottom: 1px solid var(--border);
    }
    .tab-group {
      display: inline-flex;
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 5px;
      padding: 2px;
      gap: 2px;
    }
    .tab-btn {
      background: transparent;
      color: var(--muted-fg);
      border: none;
      padding: 4px 12px;
      border-radius: 4px;
      cursor: pointer;
      font-weight: 500;
      max-width: 240px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .tab-btn.active {
      background: var(--btn-bg);
      color: var(--btn-fg);
    }
    .top-actions {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .status-indicator.online { color: var(--ok); font-weight: 500; }
    .status-indicator.warn { color: var(--warn); font-weight: 500; }
    .status-indicator.offline { color: var(--err); font-weight: 500; }

    .alert-banner {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 6px 10px;
      margin-bottom: 10px;
      border-radius: 5px;
      background: rgba(204, 167, 0, 0.12);
      border: 1px solid var(--warn);
      color: var(--warn);
    }

    .quota-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
      gap: 10px;
      margin-bottom: 10px;
    }
    .quota-card {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 10px 12px;
    }
    .quota-card-title {
      font-weight: 600;
      margin-bottom: 8px;
      font-size: 1.02em;
    }
    .q-row { margin-bottom: 6px; }
    .q-row:last-child { margin-bottom: 0; }
    .q-row-top {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 8px;
      margin-bottom: 3px;
    }
    .q-label { color: var(--muted-fg); font-size: 0.92em; }
    .q-val { font-weight: 600; }
    .q-val.ok { color: var(--ok); }
    .q-val.warn { color: var(--warn); }
    .q-val.err { color: var(--err); }
    .countdown { color: var(--muted-fg); font-weight: 400; font-size: 0.9em; }

    .bar-track {
      width: 100%;
      height: 5px;
      border-radius: 3px;
      background: rgba(255, 255, 255, 0.08);
      overflow: hidden;
    }
    .bar-fill { height: 100%; border-radius: 3px; transition: width 0.2s ease; }
    .bar-fill.ok { background: var(--ok); }
    .bar-fill.warn { background: var(--warn); }
    .bar-fill.err { background: var(--err); }

    .q-reset-time {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 0.82em;
      color: var(--muted-fg);
      margin-top: 3px;
    }
    .q-reset-label {
      color: var(--muted-fg);
    }
    .q-reset-val {
      font-weight: 500;
      color: var(--fg);
    }

    .section-card {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 10px 12px;
      margin-bottom: 10px;
    }
    .section-header {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 8px;
      margin-bottom: 8px;
    }
    .section-header-left {
      display: flex;
      align-items: baseline;
      gap: 8px;
      flex-wrap: wrap;
      flex: 1;
      min-width: 0;
    }
    .section-header h3 { margin: 0; font-size: 1.02em; font-weight: 600; }
    .section-hint { color: var(--muted-fg); font-size: 0.9em; }
    .empty-inline { color: var(--muted-fg); padding: 6px 0; }

    .help-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 18px;
      height: 18px;
      border-radius: 50%;
      border: 1px solid var(--border);
      background: transparent;
      color: var(--muted-fg);
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      padding: 0;
      line-height: 1;
      transition: all 0.15s ease;
      flex-shrink: 0;
      user-select: none;
    }
    .help-btn:hover {
      color: var(--fg);
      border-color: var(--accent);
      background: var(--hover-bg);
    }
    .help-btn.active {
      color: var(--accent);
      border-color: var(--accent);
      background: rgba(55, 148, 255, 0.15);
    }
    .help-box {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-left: 3px solid var(--accent);
      border-radius: 5px;
      padding: 10px 12px;
      margin-bottom: 10px;
      font-size: 0.9em;
      line-height: 1.45;
    }
    .help-box-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 8px;
      padding-bottom: 4px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.05);
    }
    .help-box-title {
      font-weight: 600;
      color: var(--fg);
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .help-icon {
      font-size: 1.1em;
    }
    .help-box-actions {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .help-lang-btn {
      background: transparent;
      border: 1px solid var(--border);
      color: var(--muted-fg);
      cursor: pointer;
      font-size: 11px;
      padding: 1px 6px;
      border-radius: 3px;
      line-height: 1.3;
    }
    .help-lang-btn:hover {
      color: var(--fg);
      border-color: var(--accent);
      background: var(--hover-bg);
    }
    .help-box-fa {
      border-left: 1px solid var(--border);
      border-right: 3px solid var(--accent);
      text-align: right;
    }
    .help-close-btn {
      background: transparent;
      border: none;
      color: var(--muted-fg);
      cursor: pointer;
      font-size: 12px;
      padding: 2px 5px;
      border-radius: 3px;
      line-height: 1;
    }
    .help-close-btn:hover {
      color: var(--fg);
      background: var(--hover-bg);
    }
    .help-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
      gap: 8px 14px;
    }
    .help-item {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .help-term {
      font-weight: 600;
      color: var(--accent);
      font-size: 0.95em;
    }
    .help-desc {
      color: var(--fg);
      font-size: 0.92em;
    }

    .table-wrap { overflow-x: auto; }
    .clean-table { width: 100%; border-collapse: collapse; }
    .clean-table th, .clean-table td {
      padding: 6px 8px;
      text-align: left;
      border-bottom: 1px solid var(--border);
      vertical-align: middle;
    }
    .clean-table th { color: var(--muted-fg); font-weight: 500; font-size: 0.92em; }
    .clean-table tr:last-child td { border-bottom: none; }
    .clickable-row { cursor: pointer; }
    .clickable-row:hover { background: var(--hover-bg); }

    .model-pill {
      display: inline-block;
      padding: 2px 7px;
      border-radius: 4px;
      font-size: 0.88em;
      background: rgba(55, 148, 255, 0.14);
      color: var(--fg);
      border: 1px solid rgba(55, 148, 255, 0.25);
      white-space: nowrap;
      max-width: 190px;
      overflow: hidden;
      text-overflow: ellipsis;
      vertical-align: middle;
    }

    .session-list {
      display: flex;
      flex-direction: column;
    }
    .list-toggle {
      align-self: flex-start;
      margin-top: 6px;
    }
    .session-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      padding: 6px 8px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.05);
      border-radius: 4px;
      cursor: pointer;
    }
    .session-row:hover { background: var(--hover-bg); }
    .session-row.selected { background: var(--select-bg); }

    .session-main {
      display: flex;
      align-items: center;
      gap: 6px;
      flex: 1;
      min-width: 0;
    }
    .session-title {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-weight: 500;
    }
    .session-right {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-shrink: 0;
    }
    .expand-btn {
      font-size: 0.85em;
      padding: 1px 5px;
      min-width: 56px;
      text-align: left;
    }
    .expand-spacer { display: inline-block; width: 56px; flex-shrink: 0; }
    .sub-arrow { color: var(--muted-fg); flex-shrink: 0; }
    .sub-group-title {
      margin-top: 8px;
      padding: 4px 8px;
      color: var(--muted-fg);
      font-weight: 600;
      font-size: 0.9em;
    }

    .dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      flex-shrink: 0;
      background: var(--muted-fg);
    }
    .dot.running { background: var(--accent); box-shadow: 0 0 6px var(--accent); }
    .dot.idle { background: var(--ok); opacity: 0.8; }
    .dot.muted { background: var(--muted-fg); opacity: 0.5; }

    .badge {
      display: inline-block;
      padding: 1px 5px;
      border-radius: 3px;
      font-size: 0.82em;
      background: rgba(255, 255, 255, 0.1);
      flex-shrink: 0;
    }
    .badge.active-tag { background: rgba(115, 201, 145, 0.2); color: var(--ok); }
    .badge.pinned { background: rgba(204, 167, 0, 0.2); color: var(--warn); }
    .badge.role { color: var(--muted-fg); }

    .ctx-meter {
      position: relative;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 140px;
      height: 22px;
      border-radius: 4px;
      background: rgba(20, 24, 31, 0.78);
      border: 1px solid rgba(255, 255, 255, 0.16);
      overflow: hidden;
      flex-shrink: 0;
      vertical-align: middle;
    }
    .ctx-meter.tier-low { border-color: rgba(63, 185, 80, 0.48); }
    .ctx-meter.tier-mid { border-color: rgba(56, 139, 253, 0.55); }
    .ctx-meter.tier-warn { border-color: rgba(210, 153, 34, 0.65); }
    .ctx-meter.tier-crit { border-color: rgba(248, 81, 73, 0.75); }
    .ctx-meter-fill {
      position: absolute;
      left: 0;
      top: 0;
      bottom: 0;
      transition: width 0.2s ease;
    }
    .ctx-meter-fill.tier-low { background: linear-gradient(90deg, rgba(46, 160, 67, 0.55), rgba(63, 185, 80, 0.72)); }
    .ctx-meter-fill.tier-mid { background: linear-gradient(90deg, rgba(31, 111, 235, 0.55), rgba(56, 139, 253, 0.74)); }
    .ctx-meter-fill.tier-warn { background: linear-gradient(90deg, rgba(187, 128, 9, 0.62), rgba(210, 153, 34, 0.80)); }
    .ctx-meter-fill.tier-crit { background: linear-gradient(90deg, rgba(218, 54, 51, 0.68), rgba(248, 81, 73, 0.86)); }
    .ctx-meter-text {
      position: relative;
      z-index: 1;
      padding: 0 6px;
      font-variant-numeric: tabular-nums;
      font-size: 0.86em;
      font-weight: 600;
      color: #ffffff;
      text-shadow: 0 1px 2px rgba(0, 0, 0, 0.9);
      white-space: nowrap;
    }

    .status-pill {
      font-size: 0.88em;
      padding: 1px 6px;
      border-radius: 3px;
      background: rgba(255, 255, 255, 0.07);
    }
    .status-pill.running { color: var(--accent); }
    .status-pill.idle { color: var(--ok); }

    .detail-top-card {
      margin-bottom: 10px;
    }
    .detail-header-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      margin-bottom: 6px;
    }
    .detail-header-left {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
      flex: 1;
    }
    .detail-header-right {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-shrink: 0;
    }
    .detail-title {
      margin: 0;
      font-size: 1.15em;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .detail-meta-row {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
    }

    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
      gap: 10px;
      margin-bottom: 10px;
    }
    .kpi-card {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 9px 11px;
    }
    .kpi-label { color: var(--muted-fg); font-size: 0.9em; margin-bottom: 4px; }
    .kpi-value { font-size: 1.12em; font-weight: 600; margin-bottom: 4px; }
    .kpi-value.warn { color: var(--warn); }
    .kpi-value.err { color: var(--err); }
    .kpi-sub { font-size: 0.88em; color: var(--muted-fg); }

    .breakdown-details {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 8px 12px;
      margin-bottom: 10px;
    }
    .breakdown-details summary {
      cursor: pointer;
      font-weight: 500;
      color: var(--muted-fg);
      user-select: none;
      padding: 2px 0;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .breakdown-details[open] summary { margin-bottom: 8px; color: var(--fg); }

    .chart-svg {
      width: 100%;
      height: 160px;
      background: rgba(0, 0, 0, 0.18);
      border: 1px solid var(--border);
      border-radius: 4px;
    }
    .token-groups { margin-top: 8px; }
    .token-groups-title { font-weight: 600; margin-bottom: 4px; font-size: 0.92em; }
    .token-groups-pills { display: flex; flex-wrap: wrap; gap: 6px; }
    .pill {
      background: rgba(255, 255, 255, 0.05);
      border: 1px solid var(--border);
      padding: 2px 6px;
      border-radius: 3px;
      font-size: 0.88em;
    }

    .btn {
      background: var(--btn-bg);
      color: var(--btn-fg);
      border: none;
      padding: 4px 10px;
      border-radius: 4px;
      cursor: pointer;
      white-space: nowrap;
    }
    .btn-sm {
      background: var(--btn-bg);
      color: var(--btn-fg);
      border: none;
      padding: 3px 8px;
      border-radius: 4px;
      cursor: pointer;
      font-size: 0.9em;
    }
    .btn-ghost {
      background: transparent;
      border: 1px solid var(--border);
      color: var(--fg);
      padding: 2px 7px;
      border-radius: 4px;
      cursor: pointer;
      font-size: 0.9em;
      white-space: nowrap;
    }
    .btn-ghost:hover { background: var(--hover-bg); }
    .tab-item {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      border-radius: 4px;
    }
    .tab-collapse-btn, .collapse-btn {
      background: transparent;
      border: none;
      color: var(--vscode-descriptionForeground);
      cursor: pointer;
      padding: 2px 4px;
      font-size: 0.9em;
      line-height: 1;
      border-radius: 3px;
    }
    .tab-collapse-btn:hover, .collapse-btn:hover {
      background: var(--hover-bg);
      color: var(--vscode-foreground);
    }
    .drag-grip {
      cursor: grab;
      color: var(--vscode-descriptionForeground);
      opacity: 0.65;
      font-size: 0.9em;
      user-select: none;
      padding: 0 2px;
    }
    .drag-grip:hover { opacity: 1; }
    .dragging { opacity: 0.45; }
    .drag-over { outline: 1px dashed var(--vscode-focusBorder, #007fd4); outline-offset: 2px; }

    .account-bar {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      padding: 6px 10px;
      margin-bottom: 10px;
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 6px;
    }
    .account-email {
      font-weight: 600;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      max-width: 260px;
    }
    .account-bar-actions {
      margin-left: auto;
      display: inline-flex;
      gap: 6px;
    }
    .badge.plan { background: rgba(55, 148, 255, 0.2); color: var(--accent); }
    .badge.auth.saved { background: rgba(255, 255, 255, 0.1); }
    .badge.auth.reauth { background: rgba(204, 167, 0, 0.2); color: var(--warn); }
    .acct-controls {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      margin-bottom: 8px;
    }
    .acct-input {
      background: var(--bg);
      color: var(--fg);
      border: 1px solid var(--border);
      border-radius: 4px;
      padding: 3px 7px;
      font-family: inherit;
      font-size: 0.92em;
    }
    .accounts-table .acct-email { font-size: 0.9em; }
    .acct-actions {
      display: flex;
      gap: 5px;
      flex-wrap: wrap;
    }
    .badge.stale-badge {
      background: rgba(204, 167, 0, 0.18);
      color: var(--warn);
    }
    .stale-cell { white-space: nowrap; }
    .cell-reset { font-size: 0.82em; color: var(--muted-fg); margin-top: 2px; white-space: nowrap; }
    .acct-email-sm { font-size: 0.86em; }
    .diag-grid { display: flex; flex-direction: column; gap: 4px; margin-bottom: 8px; }
    .diag-row { display: flex; gap: 12px; }
    .diag-key { color: var(--muted-fg); min-width: 130px; }
  </style>
</head>
<body>
  <div id="panel-root">
    ${bodyHtml}
  </div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();

    let dragState = null;

    document.addEventListener('dragstart', (event) => {
      const origin = event.target instanceof Element ? event.target : null;
      const item = origin ? origin.closest('[data-drag-type]') : null;
      if (!item) return;
      const dragType = item.getAttribute('data-drag-type');
      const tabId = item.getAttribute('data-tab-id');
      const sectionId = item.getAttribute('data-section-id');
      dragState = { dragType, tabId, sectionId };
      item.classList.add('dragging');
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', sectionId || tabId || '');
      }
    });

    document.addEventListener('dragover', (event) => {
      if (!dragState) return;
      const origin = event.target instanceof Element ? event.target : null;
      const target = origin ? origin.closest('[data-drag-type]') : null;
      if (!target) return;
      if (target.getAttribute('data-drag-type') !== dragState.dragType) return;
      if (dragState.dragType === 'section' && target.getAttribute('data-tab-id') !== dragState.tabId) return;
      event.preventDefault();
      target.classList.add('drag-over');
    });

    document.addEventListener('dragleave', (event) => {
      const origin = event.target instanceof Element ? event.target : null;
      const target = origin ? origin.closest('[data-drag-type]') : null;
      if (target) target.classList.remove('drag-over');
    });

    document.addEventListener('drop', (event) => {
      if (!dragState) return;
      const origin = event.target instanceof Element ? event.target : null;
      const target = origin ? origin.closest('[data-drag-type]') : null;
      if (!target) return;
      target.classList.remove('drag-over');
      if (target.getAttribute('data-drag-type') !== dragState.dragType) return;
      if (dragState.dragType === 'section' && target.getAttribute('data-tab-id') !== dragState.tabId) return;
      event.preventDefault();

      if (dragState.dragType === 'tab') {
        const container = target.closest('[data-drag-container="tabs"]');
        if (!container) return;
        const ids = Array.from(container.querySelectorAll('[data-drag-type="tab"]'))
          .map((el) => el.getAttribute('data-tab-id'))
          .filter(Boolean);
        const fromIdx = ids.indexOf(dragState.tabId);
        const toIdx = ids.indexOf(target.getAttribute('data-tab-id'));
        if (fromIdx !== -1 && toIdx !== -1 && fromIdx !== toIdx) {
          ids.splice(toIdx, 0, ids.splice(fromIdx, 1)[0]);
          vscode.postMessage({ type: 'reorderTabs', order: ids });
        }
      } else if (dragState.dragType === 'section') {
        const container = target.closest('[data-drag-container="' + dragState.tabId + '"]');
        if (!container) return;
        const ids = Array.from(container.querySelectorAll('[data-drag-type="section"]'))
          .map((el) => el.getAttribute('data-section-id'))
          .filter(Boolean);
        const fromIdx = ids.indexOf(dragState.sectionId);
        const toIdx = ids.indexOf(target.getAttribute('data-section-id'));
        if (fromIdx !== -1 && toIdx !== -1 && fromIdx !== toIdx) {
          ids.splice(toIdx, 0, ids.splice(fromIdx, 1)[0]);
          vscode.postMessage({ type: 'reorderSections', tab: dragState.tabId, order: ids });
        }
      }
    });

    document.addEventListener('dragend', () => {
      dragState = null;
      document.querySelectorAll('.dragging, .drag-over').forEach((el) => {
        el.classList.remove('dragging', 'drag-over');
      });
    });

    document.addEventListener('click', (event) => {
      const origin = event.target instanceof Element ? event.target : event.target && event.target.parentElement;
      const target = origin ? origin.closest('[data-action]') : null;
      if (!target) return;
      const action = target.getAttribute('data-action');
      const sessionId = target.getAttribute('data-session-id');
      const tab = target.getAttribute('data-tab');

      if (action === 'toggleTabCollapse') {
        event.preventDefault();
        event.stopPropagation();
        const tabId = target.getAttribute('data-tab-id');
        if (tabId) {
          vscode.postMessage({ type: 'toggleTabCollapse', tab: tabId });
        }
      } else if (action === 'toggleSectionCollapse') {
        event.preventDefault();
        event.stopPropagation();
        const sectionId = target.getAttribute('data-section-id');
        if (sectionId) {
          vscode.postMessage({ type: 'toggleSectionCollapse', sectionId });
        }
      } else if (action === 'toggleHelp') {
        event.preventDefault();
        event.stopPropagation();
        const helpId = target.getAttribute('data-help-id');
        if (helpId) {
          const parentDetails = target.closest('details');
          if (parentDetails && !parentDetails.open) {
            parentDetails.open = true;
            vscode.postMessage({ type: 'toggleBreakdown', open: true });
          }
          const box = document.getElementById('help-box-' + helpId);
          if (box) {
            box.classList.toggle('hidden');
            const isNowOpen = !box.classList.contains('hidden');
            const btns = document.querySelectorAll('[data-action="toggleHelp"][data-help-id="' + helpId + '"]');
            btns.forEach((btn) => {
              if (btn.classList.contains('help-btn')) {
                btn.classList.toggle('active', isNowOpen);
              }
            });
            vscode.postMessage({ type: 'toggleHelp', helpId, open: isNowOpen });
          }
        }
      } else if (action === 'toggleHelpLang') {
        event.preventDefault();
        event.stopPropagation();
        vscode.postMessage({ type: 'toggleHelpLang' });
      } else if (action === 'toggleBreakdown') {
        event.preventDefault();
        event.stopPropagation();
        const detailsEl = target.closest('details');
        const nextOpen = detailsEl ? !detailsEl.open : true;
        if (detailsEl) detailsEl.open = nextOpen;
        vscode.postMessage({ type: 'toggleBreakdown', open: nextOpen });
      } else if (action === 'toggleExpand' && sessionId) {
        event.stopPropagation();
        vscode.postMessage({ type: 'toggleExpand', sessionId });
      } else if (action === 'toggleListExpand') {
        event.stopPropagation();
        const list = target.getAttribute('data-list');
        if (list) {
          vscode.postMessage({ type: 'toggleListExpand', list });
        }
      } else if (action === 'openSettings') {
        event.stopPropagation();
        vscode.postMessage({ type: 'openSettings' });
      } else if ((action === 'pinSession' || action === 'unpinSession')) {
        event.stopPropagation();
        if (action === 'pinSession' && sessionId) {
          vscode.postMessage({ type: 'pinSession', sessionId });
        } else {
          vscode.postMessage({ type: 'unpinSession' });
        }
      } else if (action === 'selectSession' && sessionId) {
        vscode.postMessage({ type: 'selectSession', sessionId });
      } else if (action === 'switchTab' && tab) {
        vscode.postMessage({ type: 'switchTab', tab });
      } else if (action === 'toggleScope') {
        vscode.postMessage({ type: 'toggleScope' });
      } else if (action === 'refresh') {
        vscode.postMessage({ type: 'refresh' });
      } else if (action === 'switchAccount') {
        vscode.postMessage({ type: 'switchAccount', email: target.getAttribute('data-email') || undefined });
      } else if (action === 'addAccount') {
        vscode.postMessage({ type: 'addAccount' });
      } else if (action === 'saveCurrentAccount') {
        vscode.postMessage({ type: 'saveCurrentAccount' });
      } else if (action === 'editAccount') {
        const email = target.getAttribute('data-email');
        const field = target.getAttribute('data-field');
        if (email && field) {
          vscode.postMessage({ type: 'editAccount', email, field });
        }
      } else if (action === 'removeAccount') {
        const email = target.getAttribute('data-email');
        if (email) {
          vscode.postMessage({ type: 'removeAccount', email });
        }
      } else if (action === 'reauthAccount') {
        const email = target.getAttribute('data-email');
        if (email) {
          vscode.postMessage({ type: 'reauthAccount', email });
        }
      } else if (action === 'exportHistory') {
        const format = target.getAttribute('data-format');
        if (format === 'csv' || format === 'json') {
          vscode.postMessage({ type: 'exportHistory', format });
        }
      } else if (action === 'exportAccounts') {
        vscode.postMessage({ type: 'exportAccounts' });
      } else if (action === 'importAccounts') {
        vscode.postMessage({ type: 'importAccounts' });
      } else if (action === 'reconnectHub') {
        vscode.postMessage({ type: 'reconnectHub' });
      } else if (action === 'restartBackend') {
        vscode.postMessage({ type: 'restartBackend' });
      } else if (action === 'inspectBridge') {
        vscode.postMessage({ type: 'inspectBridge' });
      }
    });

    document.addEventListener('change', (event) => {
      const origin = event.target instanceof Element ? event.target : null;
      if (!origin) return;
      const action = origin.getAttribute('data-action');
      if (action === 'accountSearch') {
        vscode.postMessage({ type: 'accountSearch', value: origin.value });
      } else if (action === 'accountGroupFilter') {
        vscode.postMessage({ type: 'accountGroupFilter', value: origin.value });
      }
    });

    window.addEventListener('message', (event) => {
      const message = event.data;
      if (message && message.type === 'updateState') {
        const root = document.getElementById('panel-root');
        if (root && typeof message.bodyHtml === 'string') {
          const prevScroll = window.scrollY;
          // innerHTML replacement destroys the focused element: remember the search input
          // (and caret) so typing keeps working across re-renders.
          const prevActive = document.activeElement instanceof HTMLInputElement ? document.activeElement : null;
          const prevSelection =
            prevActive && prevActive.getAttribute('data-action') === 'accountSearch'
              ? { start: prevActive.selectionStart, end: prevActive.selectionEnd }
              : null;
          root.innerHTML = message.bodyHtml;
          window.scrollTo(0, prevScroll);
          if (prevSelection) {
            const search = root.querySelector(
              'input[data-action="accountSearch"]',
            );
            if (search) {
              search.focus();
              search.setSelectionRange(prevSelection.start, prevSelection.end);
            }
          }
        }
      }
    });

    function updateCountdowns() {
      const els = document.querySelectorAll('.countdown[data-reset-at]');
      const now = Date.now();
      for (let i = 0; i < els.length; i++) {
        const el = els[i];
        if (el.getAttribute('data-ready') === '1') {
          el.textContent = '(Ready)';
          continue;
        }
        if (el.getAttribute('data-exhausted') === '1') {
          el.textContent = '(Exhausted)';
          continue;
        }
        const resetAt = el.getAttribute('data-reset-at');
        if (!resetAt) continue;
        const ts = Date.parse(resetAt);
        if (!Number.isFinite(ts)) continue;
        const diffMs = ts - now;
        if (diffMs <= 0) {
          el.textContent = '(Ready)';
          continue;
        }
        const totalMin = Math.ceil(diffMs / 60000);
        const hours = Math.floor(totalMin / 60);
        const mins = totalMin % 60;
        el.textContent = hours > 0
          ? '(Resets in ' + hours + 'h ' + mins + 'm)'
          : '(Resets in ' + mins + 'm)';
      }
    }
    setInterval(updateCountdowns, 30000);
  </script>
</body>
</html>`;
}
