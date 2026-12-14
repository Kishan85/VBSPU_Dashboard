import { DecimalPipe } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  HostListener,
  inject,
  OnInit,
  signal,
  viewChild
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { EChartsOption } from 'echarts';
import { environment } from '../../../../environments/environment';
import { EchartDirective } from '../../components/echart/echart.directive';
import {
  buildSummaryPdfHtml as createRemunerationSummaryPdf,
  printHtml as openRemunerationPrint
} from './remuneration-summary-print';

type SummaryView = 'summary' | 'approval' | 'twf-it' | 'bank-payment';
type SpendFocus = 'budget' | 'actual' | 'paid' | 'pending' | 'balance' | 'util';
type RemStatus = 'P' | 'C' | 'S' | 'A' | 'ALL';

interface StatusCounts {
  P: number;
  C: number;
  S: number;
  A: number;
  ALL: number;
}

interface SummaryKpis {
  approvedExaminers: number;
  grossAmount: number;
  tds: number;
  netAmount: number;
}

interface SummaryRow {
  evlCode: string | null;
  examinerName: string | null;
  subject: string | null;
  college: string | null;
  natureOfAppointment?: string | null;
  panNo?: string | null;
  bankName?: string | null;
  bankBranch?: string | null;
  bankAccNo?: string | null;
  ifsc?: string | null;
  voucherNo?: string | null;
  status?: string | null;
  remark?: string | null;
  da?: number;
  ta?: number;
  paperSetter?: number;
  remunerationUg?: number;
  remunerationPg?: number;
  /** Portal PDF “Total” = Remuneration UG + PG. */
  remunerationTotal?: number;
  totalCopiesUg?: number;
  totalCopiesPg?: number;
  grossAmount: number;
  tds: number;
  twf?: number;
  netAmount: number;
  twfWaived?: boolean;
  twfApplied?: boolean;
  tdsWaived?: boolean;
  tdsApplied?: boolean;
  approvedOn?: string | null;
  approvedOnDisplay?: string | null;
  createdBy?: string | null;
}

interface ExpenditureOverview {
  ugRate: number;
  pgRate: number;
  copies: {
    codedUg: number;
    codedPg: number;
    scheduleUg?: number;
    schedulePg?: number;
    evaluatedUg: number;
    evaluatedPg: number;
    examDatesTotal?: number;
  };
  totalBudget: number;
  actualExpenditure: number;
  totalPaid: number;
  pendingPayment: number;
  budgetBalance: number;
  utilizationPct: number;
  breakdown?: {
    budgetUg: number;
    budgetPg: number;
    actualUg: number;
    actualPg: number;
    paidUg: number;
    paidPg: number;
    budgetDaUg?: number;
    budgetDaPg?: number;
    budgetDa?: number;
    actualDaUg?: number;
    actualDaPg?: number;
    actualDa?: number;
  };
  daRate?: number;
  ugDaCopiesPerUnit?: number;
  pgDaCopiesPerUnit?: number;
}

interface ReportResponse {
  view: SummaryView;
  summary: SummaryKpis;
  rows: SummaryRow[];
  counts?: StatusCounts;
  expenditure?: ExpenditureOverview;
  emptyMessage?: string;
}

interface FiltersResponse {
  subjects: string[];
  natures: string[];
}

/** Remuneration Summary — PU_2027 approved remuneration (portal mirror). */
@Component({
  selector: 'app-remuneration-summary',
  imports: [RouterLink, FormsModule, DecimalPipe, EchartDirective],
  templateUrl: './remuneration-summary.component.html',
  styleUrl: './remuneration-summary.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class RemunerationSummaryComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly subjectInput = viewChild<ElementRef<HTMLInputElement>>('subjectInput');

  protected readonly subjects = signal<string[]>([]);
  protected readonly subjectQuery = signal('');
  protected readonly subjectOpen = signal(false);
  protected readonly subjectHighlight = signal(-1);
  protected readonly filteredSubjects = computed(() => {
    const q = this.subjectQuery().trim().toLowerCase();
    const list = this.subjects();
    const selected = (this.filters.subject || '').trim().toLowerCase();
    // Re-open with a selected subject → show full list until user types a new search.
    if (!q || q === selected) return list;
    return list.filter((s) => s.toLowerCase().includes(q));
  });
  protected readonly natures = signal<string[]>([]);
  protected readonly rows = signal<SummaryRow[]>([]);
  protected readonly summary = signal<SummaryKpis>({
    approvedExaminers: 0,
    grossAmount: 0,
    tds: 0,
    netAmount: 0
  });
  protected readonly expenditure = signal<ExpenditureOverview | null>(null);
  /** Total Budget detail open by default (same as VC Remuneration). */
  protected readonly spendFocus = signal<SpendFocus | null>('budget');
  protected readonly view = signal<SummaryView>('summary');
  /** Same status tabs as Examiner Remuneration Report (summary view only). */
  protected readonly remStatus = signal<RemStatus>('ALL');
  protected readonly statusCounts = signal<StatusCounts>({ P: 0, C: 0, S: 0, A: 0, ALL: 0 });
  protected readonly statusTabs: { key: RemStatus; label: string }[] = [
    { key: 'P', label: 'Pending' },
    { key: 'C', label: 'Sent to COE' },
    { key: 'S', label: 'Sent to Account' },
    { key: 'A', label: 'Approved' },
    { key: 'ALL', label: 'All' }
  ];
  protected readonly emptyMessage = signal('No approved record found.');
  protected readonly loadingFilters = signal(true);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly searchQuery = signal('');
  protected readonly page = signal(1);
  /** 0 = all rows on one page. */
  protected readonly pageSize = signal(25);
  protected readonly pageSizeOptions: Array<number | 'all'> = [25, 50, 100, 'all'];

  protected filters = {
    subject: '',
    nature: '',
    evlCode: '',
    approvedFrom: '',
    approvedTo: ''
  };

  protected readonly filteredRows = computed(() => {
    let list = this.rows();
    if (this.view() === 'summary') {
      const st = this.remStatus();
      if (st !== 'ALL') {
        list = list.filter((r) => String(r.status || '').toUpperCase() === st);
      }
    }
    const q = this.searchQuery().trim().toLowerCase();
    if (!q) return list;
    return list.filter((r) => rowMatches(r, q));
  });

  protected readonly filteredSummary = computed(() => {
    // Summary view: KPIs follow the active status tab (Pending / COE / Account / Approved / All).
    if (this.view() === 'summary') {
      const list = this.filteredRows();
      return {
        approvedExaminers: list.length,
        grossAmount: list.reduce((n, r) => n + (r.grossAmount || 0), 0),
        tds: list.reduce((n, r) => n + (r.tds || 0), 0),
        netAmount: list.reduce((n, r) => n + (r.netAmount || 0), 0)
      };
    }
    const list = this.filteredRows().filter((r) => !r.status || r.status === 'A');
    if (this.view() === 'approval' || this.view() === 'twf-it') {
      return {
        approvedExaminers: list.length,
        grossAmount: list.reduce((n, r) => n + (r.grossAmount || 0), 0),
        tds: list.reduce((n, r) => n + (r.tds || 0), 0),
        netAmount: list.reduce((n, r) => n + (r.netAmount || 0), 0)
      };
    }
    const all = this.filteredRows();
    return {
      approvedExaminers: all.length,
      grossAmount: all.reduce((n, r) => n + (r.grossAmount || 0), 0),
      tds: all.reduce((n, r) => n + (r.tds || 0), 0),
      netAmount: all.reduce((n, r) => n + (r.netAmount || 0), 0)
    };
  });

  protected readonly statusTabLabel = computed(() => {
    const tab = this.statusTabs.find((t) => t.key === this.remStatus());
    return tab?.label || 'All';
  });

  protected readonly expenditureKpis = computed(() => {
    const e = this.expenditure();
    const c = e?.copies;
    const b = e?.breakdown;
    const scheduleUg = c?.scheduleUg ?? c?.codedUg ?? 0;
    const schedulePg = c?.schedulePg ?? c?.codedPg ?? 0;
    const totals = this.tableTotals();
    const paidCopy = this.view() === 'summary' ? totals.total : e?.totalPaid ?? 0;
    const gross = this.filteredSummary().grossAmount || 0;
    const allowGap =
      this.view() === 'summary'
        ? Math.round((totals.da + totals.ta) * 100) / 100
        : Math.max(0, Math.round((gross - paidCopy) * 100) / 100);
    const statusHint =
      this.view() === 'summary' ? ` · ${this.statusTabLabel()} (${this.filteredRows().length})` : '';
    const paidLabel =
      this.view() === 'summary' && this.remStatus() !== 'A' && this.remStatus() !== 'ALL'
        ? `${this.statusTabLabel()} Gross`
        : this.view() === 'summary' && this.remStatus() === 'ALL'
          ? 'Gross (All statuses)'
          : 'Total Paid';
    return [
      {
        key: 'budget' as const,
        label: 'Total Budget',
        value: e?.totalBudget ?? 0,
        hint: `UG ${scheduleUg.toLocaleString('en-IN')} · PG ${schedulePg.toLocaleString('en-IN')}`,
        tone: 'blue'
      },
      {
        key: 'actual' as const,
        label: 'Actual Expenditure',
        value: e?.actualExpenditure ?? 0,
        hint: `UG ₹ ${(b?.actualUg ?? 0).toLocaleString('en-IN')} · PG ₹ ${(b?.actualPg ?? 0).toLocaleString('en-IN')}`,
        tone: 'violet'
      },
      {
        key: 'paid' as const,
        label: paidLabel,
        value: gross,
        hint: `Copy rem ₹ ${paidCopy.toLocaleString('en-IN')} + DA/TA ₹ ${allowGap.toLocaleString('en-IN')}${statusHint}`,
        tone: 'green'
      },
      {
        key: 'pending' as const,
        label: 'Pending Payment',
        // Actual is copy-rem only; do not subtract Gross (includes DA/TA) or All-status bills.
        value: e?.pendingPayment ?? Math.max(0, (e?.actualExpenditure ?? 0) - (e?.totalPaid ?? 0)),
        hint: 'Actual − Paid copy rem (approved)',
        tone: 'amber'
      },
      {
        key: 'balance' as const,
        label: 'Budget Balance',
        value: e?.budgetBalance ?? 0,
        hint: 'Budget − Actual',
        tone: 'teal'
      },
      {
        key: 'util' as const,
        label: 'Budget Utilization',
        value: e?.utilizationPct ?? 0,
        hint: 'Actual ÷ Budget',
        tone: 'indigo',
        isPct: true
      }
    ];
  });

  protected readonly spendDetail = computed(() => {
    const focus = this.spendFocus();
    const e = this.expenditure();
    const c = e?.copies;
    const b = e?.breakdown;
    const ugRate = e?.ugRate ?? 20;
    const pgRate = e?.pgRate ?? 25;
    const scheduleUg = c?.scheduleUg ?? c?.codedUg ?? 0;
    const schedulePg = c?.schedulePg ?? c?.codedPg ?? 0;
    const evalUg = c?.evaluatedUg ?? 0;
    const evalPg = c?.evaluatedPg ?? 0;
    const statusTotals = this.tableTotals();
    let paidUg = b?.paidUg ?? 0;
    let paidPg = b?.paidPg ?? 0;
    let paidCopy = e?.totalPaid ?? 0;
    if (this.view() === 'summary') {
      paidUg = 0;
      paidPg = 0;
      for (const r of this.filteredRows()) {
        paidUg += Number(r.remunerationUg) || 0;
        paidPg += Number(r.remunerationPg) || 0;
      }
      paidCopy = statusTotals.total;
    }
    const gross = this.filteredSummary().grossAmount || 0;
    const allowGap = Math.max(0, Math.round((gross - paidCopy) * 100) / 100);
    const examDates = c?.examDatesTotal ?? 0;
    const inr = (n: number) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 });
    const statusName = this.statusTabLabel();

    if (!focus) return null;

    const ugDaUnit = e?.ugDaCopiesPerUnit ?? 125;
    const pgDaUnit = e?.pgDaCopiesPerUnit ?? 100;
    const daRate = e?.daRate ?? 540;

    if (focus === 'budget') {
      const daUg = b?.budgetDaUg ?? 0;
      const daPg = b?.budgetDaPg ?? 0;
      const daTotal = b?.budgetDa ?? daUg + daPg;
      return {
        title: 'Total Budget · UG vs PG',
        sub: `Copy rem + DA · UG DA = copies÷${ugDaUnit}×₹${daRate} · PG DA = copies÷${pgDaUnit}×₹${daRate}`,
        pills: [
          { kicker: `UG rem · × ₹${ugRate}`, amount: b?.budgetUg ?? 0, meta: `${inr(scheduleUg)} copies`, tone: 'ug' as const },
          { kicker: `PG rem · × ₹${pgRate}`, amount: b?.budgetPg ?? 0, meta: `${inr(schedulePg)} copies`, tone: 'pg' as const },
          { kicker: 'UG DA', amount: daUg, meta: `${inr(scheduleUg)} ÷ ${ugDaUnit} × ₹${daRate}`, tone: 'ug' as const },
          { kicker: 'PG DA', amount: daPg, meta: `${inr(schedulePg)} ÷ ${pgDaUnit} × ₹${daRate}`, tone: 'pg' as const },
          { kicker: 'DA total', amount: daTotal, meta: 'UG DA + PG DA', tone: 'pg' as const },
          { kicker: 'Total Budget', amount: e?.totalBudget ?? 0, meta: 'Copy rem only (UG + PG)', tone: 'total' as const }
        ],
        bar: [
          { name: `UG rem · ${inr(scheduleUg)}`, value: b?.budgetUg ?? 0, color: '#2563eb' },
          { name: `PG rem · ${inr(schedulePg)}`, value: b?.budgetPg ?? 0, color: '#6d28d9' },
          { name: 'UG DA', value: daUg, color: '#ea580c' },
          { name: 'PG DA', value: daPg, color: '#d97706' },
          { name: 'DA total', value: daTotal, color: '#c2410c' },
          {
            name: `Copy rem total · ${inr(scheduleUg + schedulePg)}`,
            value: e?.totalBudget ?? 0,
            color: '#1f4b7a'
          }
        ],
        pie: [
          { name: 'UG rem', value: b?.budgetUg ?? 0 },
          { name: 'PG rem', value: b?.budgetPg ?? 0 },
          { name: 'UG DA', value: daUg },
          { name: 'PG DA', value: daPg }
        ],
        pieCenter: `₹ ${inr(e?.totalBudget ?? 0)}`,
        pieSub: 'Budget',
        pieColors: ['#2563eb', '#6d28d9', '#ea580c', '#d97706']
      };
    }

    if (focus === 'actual') {
      const daUg = b?.actualDaUg ?? 0;
      const daPg = b?.actualDaPg ?? 0;
      const daTotal = b?.actualDa ?? daUg + daPg;
      return {
        title: 'Actual Expenditure · UG vs PG',
        sub: `Evaluated copies · rem + DA (UG÷${ugDaUnit}×₹${daRate}, PG÷${pgDaUnit}×₹${daRate})`,
        pills: [
          { kicker: `UG rem · × ₹${ugRate}`, amount: b?.actualUg ?? 0, meta: `${inr(evalUg)} copies`, tone: 'ug' as const },
          { kicker: `PG rem · × ₹${pgRate}`, amount: b?.actualPg ?? 0, meta: `${inr(evalPg)} copies`, tone: 'pg' as const },
          { kicker: 'UG DA', amount: daUg, meta: `${inr(evalUg)} ÷ ${ugDaUnit} × ₹${daRate}`, tone: 'ug' as const },
          { kicker: 'PG DA', amount: daPg, meta: `${inr(evalPg)} ÷ ${pgDaUnit} × ₹${daRate}`, tone: 'pg' as const },
          { kicker: 'DA total', amount: daTotal, meta: 'UG DA + PG DA', tone: 'pg' as const },
          { kicker: 'Actual Expenditure', amount: e?.actualExpenditure ?? 0, meta: 'Copy rem only (UG + PG)', tone: 'total' as const }
        ],
        bar: [
          { name: 'UG rem', value: b?.actualUg ?? 0, color: '#2563eb' },
          { name: 'PG rem', value: b?.actualPg ?? 0, color: '#6d28d9' },
          { name: 'UG DA', value: daUg, color: '#ea580c' },
          { name: 'PG DA', value: daPg, color: '#d97706' },
          { name: 'DA total', value: daTotal, color: '#c2410c' },
          { name: 'Copy rem total', value: e?.actualExpenditure ?? 0, color: '#1f4b7a' }
        ],
        pie: [
          { name: 'UG rem', value: b?.actualUg ?? 0 },
          { name: 'PG rem', value: b?.actualPg ?? 0 },
          { name: 'UG DA', value: daUg },
          { name: 'PG DA', value: daPg }
        ],
        pieCenter: `₹ ${inr(e?.actualExpenditure ?? 0)}`,
        pieSub: 'Actual',
        pieColors: ['#2563eb', '#6d28d9', '#ea580c', '#d97706']
      };
    }

    if (focus === 'paid') {
      const da = statusTotals.da || 0;
      const ta = statusTotals.ta || 0;
      const daUg = b?.actualDaUg ?? 0;
      const daPg = b?.actualDaPg ?? 0;
      const formulaDa = b?.actualDa ?? daUg + daPg;
      const pending =
        e?.pendingPayment ?? Math.max(0, (e?.actualExpenditure ?? 0) - (e?.totalPaid ?? 0));
      const billDaLabel = this.remStatus() === 'A' ? 'Paid DA' : `DA (${statusName})`;
      const billTaLabel = this.remStatus() === 'A' ? 'Paid TA' : `TA (${statusName})`;
      const grossLabel = this.remStatus() === 'A' ? 'Gross paid' : `Gross (${statusName})`;
      return {
        title: `Total Paid · Expected DA vs ${statusName}`,
        sub: `${statusName} tab · ${this.filteredRows().length} examiners. Expected DA = formula (not paid). Bill amounts = this tab only.`,
        sections: [
          {
            title: 'Expected DA',
            hint: `Estimate · UG÷${ugDaUnit}×₹${daRate} · PG÷${pgDaUnit}×₹${daRate}`,
            pills: [
              { kicker: 'Expected UG DA', amount: daUg, meta: `eval ÷ ${ugDaUnit} × ₹${daRate}`, tone: 'ug' as const },
              { kicker: 'Expected PG DA', amount: daPg, meta: `eval ÷ ${pgDaUnit} × ₹${daRate}`, tone: 'pg' as const },
              { kicker: 'Expected DA total', amount: formulaDa, meta: 'Not paid · estimate only', tone: 'total' as const }
            ]
          },
          {
            title: `${statusName} (from bills)`,
            hint: `Amounts from ${statusName.toLowerCase()} rows in this tab`,
            pills: [
              {
                kicker: `Copy rem`,
                amount: paidCopy,
                meta: `UG ₹ ${inr(paidUg)} · PG ₹ ${inr(paidPg)}`,
                tone: 'ug' as const
              },
              { kicker: billDaLabel, amount: da, meta: `${statusName} bills`, tone: 'pg' as const },
              { kicker: billTaLabel, amount: ta, meta: `Travel · ${statusName}`, tone: 'ug' as const },
              { kicker: `DA + TA`, amount: da + ta, meta: 'Allowances for this tab', tone: 'pg' as const },
              { kicker: grossLabel, amount: gross, meta: 'Copy rem + DA + TA', tone: 'total' as const }
            ]
          }
        ],
        pills: [],
        bar: [
          { name: 'Expected DA', value: formulaDa, color: '#ea580c' },
          { name: billDaLabel, value: da, color: '#15803d' },
          { name: billTaLabel, value: ta, color: '#ca8a04' },
          { name: 'Copy rem', value: paidCopy, color: '#16a34a' },
          { name: grossLabel, value: gross, color: '#7c3aed' }
        ],
        barCompare: [
          { name: 'Total Budget', value: e?.totalBudget ?? 0, color: '#1f4b7a' },
          { name: 'Actual Expenditure', value: e?.actualExpenditure ?? 0, color: '#6d28d9' },
          { name: grossLabel, value: gross, color: '#16a34a' },
          { name: 'Pending Payment', value: pending, color: '#b45309' }
        ],
        pie: [
          { name: 'UG rem', value: paidUg },
          { name: 'PG rem', value: paidPg },
          { name: 'DA', value: da },
          { name: 'TA', value: ta }
        ],
        pieCenter: `₹ ${inr(gross)}`,
        pieSub: statusName,
        pieColors: ['#2563eb', '#6d28d9', '#15803d', '#ca8a04']
      };
    }

    if (focus === 'pending') {
      const bankPaid = e?.totalPaid ?? 0;
      const pendingAmt =
        e?.pendingPayment ?? Math.max(0, (e?.actualExpenditure ?? 0) - bankPaid);
      return {
        title: 'Pending Payment',
        sub: 'Pending = Actual Expenditure − Approved paid copy rem (not Gross / DA-TA)',
        pills: [
          { kicker: 'Actual', amount: e?.actualExpenditure ?? 0, meta: 'Evaluated × rates', tone: 'ug' as const },
          { kicker: 'Paid copy rem', amount: bankPaid, meta: 'Approved bank payments', tone: 'pg' as const },
          { kicker: 'Pending', amount: pendingAmt, meta: 'Actual − Paid copy rem', tone: 'total' as const }
        ],
        bar: [
          { name: 'Actual', value: e?.actualExpenditure ?? 0, color: '#6d28d9' },
          { name: 'Paid copy rem', value: bankPaid, color: '#16a34a' },
          { name: 'Pending', value: pendingAmt, color: '#d97706' }
        ],
        pie: [
          { name: 'Paid', value: bankPaid },
          { name: 'Pending', value: pendingAmt }
        ],
        pieCenter: `₹ ${inr(e?.actualExpenditure ?? 0)}`,
        pieSub: 'Of Actual',
        pieColors: ['#16a34a', '#d97706']
      };
    }

    if (focus === 'balance') {
      return {
        title: 'Budget Balance',
        sub: 'Balance = Total Budget − Actual Expenditure',
        pills: [
          { kicker: 'Budget', amount: e?.totalBudget ?? 0, meta: 'Exam Schedule', tone: 'ug' as const },
          { kicker: 'Actual', amount: e?.actualExpenditure ?? 0, meta: 'Evaluated', tone: 'pg' as const },
          { kicker: 'Balance', amount: e?.budgetBalance ?? 0, meta: 'Budget − Actual', tone: 'total' as const }
        ],
        bar: [
          { name: 'Budget', value: e?.totalBudget ?? 0, color: '#1f4b7a' },
          { name: 'Actual', value: e?.actualExpenditure ?? 0, color: '#6d28d9' },
          { name: 'Balance', value: Math.max(0, e?.budgetBalance ?? 0), color: '#0f766e' }
        ],
        pie: [
          { name: 'Spent', value: Math.max(0, e?.actualExpenditure ?? 0) },
          { name: 'Balance', value: Math.max(0, e?.budgetBalance ?? 0) }
        ],
        pieCenter: `₹ ${inr(e?.budgetBalance ?? 0)}`,
        pieSub: 'Balance',
        pieColors: ['#6d28d9', '#0f766e']
      };
    }

    return {
      title: 'Budget Utilization',
      sub: `Utilized ${e?.utilizationPct ?? 0}% · Actual ÷ Budget`,
      pills: [
        { kicker: 'Budget', amount: e?.totalBudget ?? 0, meta: '100%', tone: 'ug' as const },
        { kicker: 'Spent (Actual)', amount: e?.actualExpenditure ?? 0, meta: `${e?.utilizationPct ?? 0}%`, tone: 'pg' as const },
        {
          kicker: 'Remaining',
          amount: Math.max(0, e?.budgetBalance ?? 0),
          meta: `${Math.max(0, Math.round((100 - (e?.utilizationPct ?? 0)) * 100) / 100)}%`,
          tone: 'total' as const
        }
      ],
      bar: [
        { name: 'Budget', value: e?.totalBudget ?? 0, color: '#1f4b7a' },
        { name: 'Spent', value: e?.actualExpenditure ?? 0, color: '#6d28d9' },
        { name: 'Remaining', value: Math.max(0, e?.budgetBalance ?? 0), color: '#94a3b8' }
      ],
      pie: [
        { name: 'Spent', value: Math.max(0, e?.actualExpenditure ?? 0) },
        { name: 'Remaining', value: Math.max(0, e?.budgetBalance ?? 0) }
      ],
      pieCenter: `${e?.utilizationPct ?? 0}%`,
      pieSub: 'Utilized',
      pieColors: ['#6d28d9', '#cbd5e1']
    };
  });

  protected readonly spendDetailBarOptions = computed((): EChartsOption => {
    const d = this.spendDetail();
    return spendBarOptions(d?.bar ?? [{ name: '—', value: 0, color: '#94a3b8' }]);
  });

  protected readonly spendDetailCompareOptions = computed((): EChartsOption => {
    const d = this.spendDetail() as { barCompare?: { name: string; value: number; color: string }[] } | null;
    const items = d?.barCompare;
    if (!items?.length) return {};
    return spendBarOptions(items);
  });

  protected readonly spendDetailPieOptions = computed((): EChartsOption => {
    const d = this.spendDetail();
    const pie = d?.pie ?? [];
    return {
      color: d?.pieColors ?? ['#2563eb', '#6d28d9'],
      tooltip: {
        trigger: 'item',
        formatter: (p: any) =>
          `${p.name}<br/><b>₹ ${Number(p.value || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}</b> (${p.percent}%)`
      },
      legend: {
        bottom: 2,
        itemWidth: 8,
        itemHeight: 8,
        textStyle: { fontSize: 11 },
        data: pie.map((p) => p.name)
      },
      title: {
        text: d?.pieCenter ?? '—',
        subtext: d?.pieSub ?? '',
        left: 'center',
        top: '36%',
        textStyle: { fontSize: 15, fontWeight: 700, color: '#1d2939' },
        subtextStyle: { fontSize: 11, color: '#667085' }
      },
      series: [
        {
          type: 'pie',
          radius: ['46%', '70%'],
          center: ['50%', '44%'],
          label: {
            show: true,
            formatter: (p: any) => `${p.percent}%`,
            fontSize: 11,
            fontWeight: 600,
            color: '#344054'
          },
          data: pie
        }
      ]
    };
  });

  protected onSpendKpiClick(key: SpendFocus): void {
    this.spendFocus.update((cur) => (cur === key ? null : key));
  }

  /** Total Paid graph opens the examiner payment table below. */
  protected onSpendChartClick(): void {
    if (this.spendFocus() !== 'paid') return;
    document.getElementById('rem-payment-table')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  protected closeSpendDetail(): void {
    this.spendFocus.set(null);
  }

  /** Footer totals for all filtered rows (not just current page). */
  protected readonly tableTotals = computed(() => {
    const t = {
      total: 0,
      twf: 0,
      da: 0,
      ta: 0,
      grossAmount: 0,
      tds: 0,
      netAmount: 0
    };
    for (const r of this.filteredRows()) {
      t.total +=
        r.remunerationTotal != null
          ? Number(r.remunerationTotal) || 0
          : (Number(r.remunerationUg) || 0) + (Number(r.remunerationPg) || 0);
      t.twf += r.twf || 0;
      t.da += r.da || 0;
      t.ta += r.ta || 0;
      t.grossAmount += r.grossAmount || 0;
      t.tds += r.tds || 0;
      t.netAmount += r.netAmount || 0;
    }
    return t;
  });

  /** Approved-only DA/TA for Total Paid detail (stable across status tabs). */
  protected readonly approvedBillTotals = computed(() => {
    const t = { da: 0, ta: 0, grossAmount: 0, rem: 0 };
    const list =
      this.view() === 'summary'
        ? this.rows().filter((r) => String(r.status || '').toUpperCase() === 'A')
        : this.filteredRows().filter((r) => !r.status || r.status === 'A');
    for (const r of list) {
      t.da += r.da || 0;
      t.ta += r.ta || 0;
      t.grossAmount += r.grossAmount || 0;
      t.rem +=
        r.remunerationTotal != null
          ? Number(r.remunerationTotal) || 0
          : (Number(r.remunerationUg) || 0) + (Number(r.remunerationPg) || 0);
    }
    return t;
  });

  protected readonly effectivePageSize = computed(() => {
    const size = this.pageSize();
    if (size === 0) return Math.max(this.filteredRows().length, 1);
    return size;
  });

  protected readonly totalPages = computed(() => {
    const total = this.filteredRows().length;
    const size = this.effectivePageSize();
    return total === 0 ? 1 : Math.ceil(total / size);
  });

  protected readonly pageStart = computed(() => {
    if (!this.filteredRows().length) return 0;
    return (Math.min(this.page(), this.totalPages()) - 1) * this.effectivePageSize() + 1;
  });

  protected readonly pageEnd = computed(() => {
    if (!this.filteredRows().length) return 0;
    return Math.min(this.pageStart() + this.effectivePageSize() - 1, this.filteredRows().length);
  });

  /** Rows for the current page with a stable serial number (1-based across pages). */
  protected readonly pagedRows = computed(() => {
    const size = this.effectivePageSize();
    const current = Math.min(this.page(), this.totalPages());
    const start = (current - 1) * size;
    const snBase = this.pageStart();
    return this.filteredRows()
      .slice(start, start + size)
      .map((row, index) => ({ row, sn: snBase + index }));
  });

  protected readonly pageTitle = computed(() => {
    switch (this.view()) {
      case 'approval':
        return 'Approval List';
      case 'twf-it':
        return 'TWF & IT Report';
      case 'bank-payment':
        return 'Bank Payment List';
      default:
        return 'Examiner Remuneration Summary';
    }
  });

  protected readonly pageSubtitle = computed(() => {
    switch (this.view()) {
      case 'approval':
        return 'Examiner remuneration approval status';
      case 'twf-it':
        return 'TWF and income-tax (IT / TDS) applied on remuneration';
      case 'bank-payment':
        return 'Bank payment list of approved remuneration';
      default:
        return 'Same bill data as Examiner Remuneration Report · Pending / COE / Account / Approved / All';
    }
  });

  protected remTotal(row: SummaryRow): number {
    if (row.remunerationTotal != null) return Number(row.remunerationTotal) || 0;
    return (Number(row.remunerationUg) || 0) + (Number(row.remunerationPg) || 0);
  }

  protected reportAsOn(): string {
    const dates = this.filteredRows()
      .map((r) => r.approvedOnDisplay || r.approvedOn)
      .filter(Boolean) as string[];
    if (!dates.length) {
      const now = new Date();
      return `${String(now.getDate()).padStart(2, '0')}-${String(now.getMonth() + 1).padStart(2, '0')}-${now.getFullYear()}`;
    }
    return dates.sort().at(-1) || '—';
  }

  ngOnInit(): void {
    this.http
      .get<FiltersResponse>(`${environment.apiUrl}/dashboard/remuneration-summary/filters`)
      .subscribe({
        next: (res) => {
          this.subjects.set(res.subjects ?? []);
          this.natures.set(res.natures ?? []);
          this.loadingFilters.set(false);
          this.search();
        },
        error: () => {
          this.loadingFilters.set(false);
          this.error.set('Could not load filter options. Is the API running?');
        }
      });
  }

  protected setView(next: SummaryView): void {
    if (this.view() === next) {
      this.search();
      return;
    }
    this.view.set(next);
    if (next === 'summary') this.remStatus.set('ALL');
    this.page.set(1);
    this.search();
  }

  protected setRemStatus(next: RemStatus): void {
    if (this.remStatus() === next) return;
    this.remStatus.set(next);
    this.page.set(1);
  }

  protected search(): void {
    this.page.set(1);
    this.loading.set(true);
    this.error.set('');
    let params = new HttpParams().set('view', this.view());
    if (this.view() === 'summary') params = params.set('status', 'ALL');
    if (this.filters.subject) params = params.set('subject', this.filters.subject);
    if (this.filters.nature.trim()) params = params.set('nature', this.filters.nature.trim());
    if (this.filters.evlCode.trim()) params = params.set('examinerCode', this.filters.evlCode.trim());
    if (this.filters.approvedFrom) params = params.set('approvedFrom', this.filters.approvedFrom);
    if (this.filters.approvedTo) params = params.set('approvedTo', this.filters.approvedTo);

    this.http.get<ReportResponse>(`${environment.apiUrl}/dashboard/remuneration-summary`, { params }).subscribe({
      next: (res) => {
        this.rows.set(res.rows ?? []);
        this.summary.set(
          res.summary ?? { approvedExaminers: 0, grossAmount: 0, tds: 0, netAmount: 0 }
        );
        this.statusCounts.set(res.counts ?? { P: 0, C: 0, S: 0, A: 0, ALL: 0 });
        this.expenditure.set(res.expenditure ?? null);
        this.spendFocus.set('budget');
        this.emptyMessage.set(res.emptyMessage || 'No examiner remuneration records found.');
        this.loading.set(false);
      },
      error: () => {
        this.rows.set([]);
        this.summary.set({ approvedExaminers: 0, grossAmount: 0, tds: 0, netAmount: 0 });
        this.statusCounts.set({ P: 0, C: 0, S: 0, A: 0, ALL: 0 });
        this.expenditure.set(null);
        this.loading.set(false);
        this.error.set('Could not load remuneration summary.');
      }
    });
  }

  protected reset(): void {
    this.filters = { subject: '', nature: '', evlCode: '', approvedFrom: '', approvedTo: '' };
    this.subjectQuery.set('');
    this.subjectOpen.set(false);
    this.subjectHighlight.set(-1);
    this.searchQuery.set('');
    if (this.view() === 'summary') this.remStatus.set('ALL');
    this.page.set(1);
    this.pageSize.set(25);
    this.error.set('');
    this.search();
  }

  @HostListener('document:click', ['$event'])
  protected onDocumentClick(event: MouseEvent): void {
    const target = event.target as Node | null;
    if (!target || !this.host.nativeElement.contains(target)) {
      this.closeSubjectDropdown(true);
      return;
    }
    const combo = this.host.nativeElement.querySelector('.combo');
    if (combo && !combo.contains(target)) {
      this.closeSubjectDropdown(true);
    }
  }

  protected openSubjectDropdown(): void {
    this.subjectOpen.set(true);
    this.subjectHighlight.set(-1);
    // Keep selected label in the input, but list shows all subjects (see filteredSubjects).
    if (this.filters.subject) {
      this.subjectQuery.set(this.filters.subject);
    }
  }

  protected onSubjectQueryInput(value: string): void {
    this.subjectQuery.set(value);
    if (value.trim().toLowerCase() !== (this.filters.subject || '').trim().toLowerCase()) {
      this.filters.subject = '';
    }
    this.subjectOpen.set(true);
    this.subjectHighlight.set(0);
  }

  protected selectSubject(subject: string): void {
    this.filters.subject = subject;
    this.subjectQuery.set(subject);
    this.subjectOpen.set(false);
    this.subjectHighlight.set(-1);
    this.search();
  }

  protected clearSubject(): void {
    this.filters.subject = '';
    this.subjectQuery.set('');
    this.subjectHighlight.set(-1);
    this.subjectOpen.set(false);
    this.search();
  }

  protected onSubjectKeydown(event: KeyboardEvent): void {
    const list = this.filteredSubjects();
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.subjectOpen.set(true);
      const next = Math.min(this.subjectHighlight() + 1, list.length - 1);
      this.subjectHighlight.set(next < 0 ? 0 : next);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.subjectHighlight.set(Math.max(this.subjectHighlight() - 1, 0));
      return;
    }
    if (event.key === 'Enter') {
      const idx = this.subjectHighlight();
      if (this.subjectOpen() && idx >= 0 && idx < list.length) {
        event.preventDefault();
        this.selectSubject(list[idx]);
      }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      this.closeSubjectDropdown(true);
    }
  }

  private closeSubjectDropdown(syncQuery: boolean): void {
    this.subjectOpen.set(false);
    this.subjectHighlight.set(-1);
    if (syncQuery) {
      this.subjectQuery.set(this.filters.subject || '');
    }
  }

  protected onSearchChange(value: string): void {
    this.searchQuery.set(value);
    this.page.set(1);
  }

  protected onPageSizeChange(value: number | 'all' | string): void {
    if (value === 'all' || value === 'All') this.pageSize.set(0);
    else this.pageSize.set(Number(value) || 25);
    this.page.set(1);
  }

  protected pageSizeLabel(size: number | 'all'): string {
    return size === 'all' ? 'All' : String(size);
  }

  protected pageSizeSelectValue(): number | 'all' {
    return this.pageSize() === 0 ? 'all' : this.pageSize();
  }

  protected firstPage(): void {
    this.page.set(1);
  }

  protected prevPage(): void {
    this.page.update((p) => Math.max(1, p - 1));
  }

  protected nextPage(): void {
    this.page.update((p) => Math.min(this.totalPages(), p + 1));
  }

  protected lastPage(): void {
    this.page.set(this.totalPages());
  }

  protected statusLabel(status: string | null | undefined): string {
    const code = String(status || '').toUpperCase();
    // Summary / Report bill workflow
    if (this.view() === 'summary') {
      switch (code) {
        case 'P':
          return 'Pending';
        case 'C':
          return 'Sent to COE';
        case 'S':
          return 'Sent to Account';
        case 'A':
          return 'Approved';
        default:
          return status || '—';
      }
    }
    // Approval / TWF lists
    switch (code) {
      case 'A':
        return 'Approved';
      case 'S':
        return 'Sent';
      case 'D':
        return 'Declined';
      case 'C':
        return 'Draft';
      case 'P':
        return 'Pending';
      default:
        return status || '—';
    }
  }

  protected exportExcel(): void {
    const list = this.filteredRows();
    if (!list.length) {
      this.error.set('No rows to export.');
      return;
    }
    this.error.set('');
    const headers = [
      '#',
      'Evaluator Code',
      'Examiner Name',
      'Nature of Appointment',
      'Bank Acc. No',
      'IFSC',
      'Subject',
      'Total',
      'TWF',
      'DA',
      'TA',
      'Gross',
      'TDS',
      'Net Amount',
      'Voucher No',
      'Approved On'
    ];
    const lines = [
      headers.join(','),
      ...list.map((r, i) =>
        [
          i + 1,
          csv(r.evlCode),
          csv(r.examinerName),
          csv(r.natureOfAppointment),
          csv(r.bankAccNo),
          csv(r.ifsc),
          csv(r.subject),
          this.remTotal(r),
          r.twf ?? 0,
          r.da ?? 0,
          r.ta ?? 0,
          r.grossAmount ?? 0,
          r.tds ?? 0,
          r.netAmount ?? 0,
          csv(r.voucherNo),
          csv(r.approvedOnDisplay || r.approvedOn)
        ].join(',')
      )
    ];
    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Examiner-Remuneration-Summary-${this.view()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  /** Portal-style PDF: Examiner Remuneration Summary (Approved). */
  protected downloadPdf(): void {
    const list = this.filteredRows();
    if (!list.length) {
      this.error.set('No rows to download.');
      return;
    }
    this.error.set('');
    openRemunerationPrint(
      createRemunerationSummaryPdf({
        reportAsOn: this.reportAsOn().replace(/\//g, '-'),
        rows: list.map((r) => ({
          evlCode: r.evlCode,
          examinerName: r.examinerName,
          natureOfAppointment: r.natureOfAppointment ?? null,
          bankAccNo: r.bankAccNo ?? null,
          ifsc: r.ifsc ?? null,
          subject: r.subject,
          total: this.remTotal(r),
          twf: r.twf ?? 0,
          da: r.da ?? 0,
          ta: r.ta ?? 0,
          grossAmount: r.grossAmount ?? 0,
          tds: r.tds ?? 0,
          netAmount: r.netAmount ?? 0,
          voucherNo: r.voucherNo ?? null,
          approvedOn: r.approvedOnDisplay || r.approvedOn || null
        }))
      })
    );
  }
}

function inr(v: number): string {
  return `₹ ${Math.round(Number(v) || 0).toLocaleString('en-IN')}`;
}

function spendBarOptions(items: { name: string; value: number; color: string }[]): EChartsOption {
  const max = Math.max(...items.map((i) => i.value), 1);
  return {
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (p: any) => `${p[0]?.name}<br/><b>${inr(Number(p[0]?.value ?? 0))}</b>`
    },
    grid: { left: 8, right: 8, top: 8, bottom: 8, containLabel: true },
    xAxis: {
      type: 'value',
      max: Math.ceil(max * 1.42),
      splitLine: { lineStyle: { color: '#f2f4f7' } },
      axisLabel: {
        fontSize: 11,
        fontWeight: 700,
        color: '#344054',
        hideOverlap: true,
        formatter: (v: number) => Math.round(v).toLocaleString('en-IN')
      }
    },
    yAxis: {
      type: 'category',
      inverse: true,
      axisTick: { show: false },
      axisLine: { show: false },
      axisLabel: { fontSize: 11, fontWeight: 700, color: '#344054', margin: 8 },
      data: items.map((i) => i.name)
    },
    series: [
      {
        type: 'bar',
        barMaxWidth: 22,
        data: items.map((i) => ({
          value: i.value,
          itemStyle: { color: i.color, borderRadius: [0, 4, 4, 0] },
          label: {
            show: true,
            position: 'right',
            distance: 6,
            color: '#101828',
            fontSize: 12,
            fontWeight: 700,
            formatter: () => inr(i.value)
          }
        }))
      }
    ]
  };
}

function rowMatches(r: SummaryRow, q: string): boolean {
  const hay = [
    r.evlCode,
    r.examinerName,
    r.subject,
    r.college,
    r.natureOfAppointment,
    r.voucherNo,
    r.status,
    r.bankAccNo,
    r.ifsc,
    r.approvedOnDisplay,
    r.remunerationTotal,
    r.da,
    r.ta,
    r.twf,
    r.grossAmount,
    r.tds,
    r.netAmount
  ]
    .join(' ')
    .toLowerCase();
  return hay.includes(q);
}

function csv(value: string | number | null | undefined): string {
  const s = value === null || value === undefined ? '' : String(value);
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}
