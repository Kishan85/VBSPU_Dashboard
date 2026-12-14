import { DecimalPipe } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { EChartsOption } from 'echarts';
import { Subscription } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { EchartDirective, EChartClick } from '../../components/echart/echart.directive';
import { fmt, PALETTE, pct, rupees } from './vc-charts';

interface SubjectRow {
  label: string;
  examiners: number;
  copies: number;
  grossAmount: number;
  netAmount: number;
  rows: {
    evlCode: string | null;
    examinerName: string | null;
    college: string | null;
    copies: number;
    grossAmount: number;
    netAmount: number;
    approvedOn: string | null;
  }[];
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
  breakdown: {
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
  notes?: { budgetSource?: string; actualSource?: string; paidSource?: string; daSource?: string };
}

interface RemunerationResponse {
  year: string;
  available: boolean;
  kpis: {
    approvedExaminers: number;
    grossAmount: number;
    tds: number;
    netAmount: number;
    pendingExaminers: number;
    pendingAmount: number;
    copies: number;
  };
  status: { code: string; label: string; examiners: number; amount: number }[];
  breakdown: {
    remunerationUg: number;
    remunerationPg: number;
    paperSetter: number;
    da: number;
    ta: number;
    tds: number;
    twf: number;
    netAmount: number;
  };
  expenditure?: ExpenditureOverview;
  subjects: SubjectRow[];
  natures: { name: string; value: number }[];
  days: { date: string; examiners: number; netAmount: number; netCum: number }[];
}

type SpendFocus = 'budget' | 'actual' | 'paid' | 'pending' | 'balance' | 'util';

const TOP_SUBJECTS = 15;
const STATUS_COLORS: Record<string, string> = { S: '#f59e0b', A: '#16a34a', D: '#dc2626', C: '#94a3b8' };

/** VC drill-down section: examiner remuneration (approved payments, approval status, subject-wise). */
@Component({
  selector: 'app-vc-remuneration',
  imports: [RouterLink, DecimalPipe, EchartDirective],
  templateUrl: './vc-remuneration.component.html',
  styleUrls: ['./vc-section.scss', './vc-remuneration.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class VcRemunerationComponent {
  private readonly http = inject(HttpClient);
  private sub?: Subscription;

  readonly year = input.required<string>();

  protected readonly data = signal<RemunerationResponse | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly subject = signal<string | null>(null);

  protected readonly fmt = fmt;
  protected readonly rupees = rupees;

  protected readonly expenditure = computed(() => this.data()?.expenditure ?? null);
  /** Which expenditure KPI detail panel is open — Total Budget open by default. */
  protected readonly spendFocus = signal<SpendFocus | null>('budget');

  protected readonly expenditureKpis = computed(() => {
    const e = this.expenditure();
    const c = e?.copies;
    const b = e?.breakdown;
    const scheduleUg = c?.scheduleUg ?? c?.codedUg ?? 0;
    const schedulePg = c?.schedulePg ?? c?.codedPg ?? 0;
    const paidCopy = e?.totalPaid ?? 0;
    const gross = this.data()?.kpis?.grossAmount ?? 0;
    const allowGap = Math.max(0, roundMoney(gross - paidCopy));
    return [
      {
        key: 'budget' as const,
        label: 'Total Budget',
        value: rupees(e?.totalBudget ?? 0),
        hint: `UG ${fmt(scheduleUg)} · PG ${fmt(schedulePg)}`,
        tone: 'blue'
      },
      {
        key: 'actual' as const,
        label: 'Actual Expenditure',
        value: rupees(e?.actualExpenditure ?? 0),
        hint: `UG ${rupees(b?.actualUg ?? 0)} · PG ${rupees(b?.actualPg ?? 0)}`,
        tone: 'violet'
      },
      {
        key: 'paid' as const,
        label: 'Total Paid',
        value: rupees(gross),
        hint: `Copy rem ${rupees(paidCopy)} + DA/TA ${rupees(allowGap)}`,
        tone: 'green'
      },
      {
        key: 'pending' as const,
        label: 'Pending Payment',
        // Actual is copy-rem only; do not subtract Gross (includes DA/TA).
        value: rupees(e?.pendingPayment ?? Math.max(0, (e?.actualExpenditure ?? 0) - paidCopy)),
        hint: 'Actual − Paid copy rem',
        tone: 'amber'
      },
      {
        key: 'balance' as const,
        label: 'Budget Balance',
        value: rupees(e?.budgetBalance ?? 0),
        hint: 'Budget − Actual',
        tone: 'teal'
      },
      {
        key: 'util' as const,
        label: 'Budget Utilization',
        value: `${e?.utilizationPct ?? 0}%`,
        hint: 'Actual ÷ Budget',
        tone: 'indigo'
      }
    ];
  });

  /** Detail panel model for the focused KPI (pills + charts). */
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
    const paidUg = b?.paidUg ?? 0;
    const paidPg = b?.paidPg ?? 0;
    const gross = this.data()?.kpis?.grossAmount ?? 0;
    const allowGap = Math.max(0, roundMoney(gross - (e?.totalPaid ?? 0)));
    const examDates = c?.examDatesTotal ?? 0;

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
          { kicker: `UG rem · × ₹${ugRate}`, amount: b?.budgetUg ?? 0, meta: `${fmt(scheduleUg)} copies`, tone: 'ug' as const },
          { kicker: `PG rem · × ₹${pgRate}`, amount: b?.budgetPg ?? 0, meta: `${fmt(schedulePg)} copies`, tone: 'pg' as const },
          { kicker: 'UG DA', amount: daUg, meta: `${fmt(scheduleUg)} ÷ ${ugDaUnit} × ₹${daRate}`, tone: 'ug' as const },
          { kicker: 'PG DA', amount: daPg, meta: `${fmt(schedulePg)} ÷ ${pgDaUnit} × ₹${daRate}`, tone: 'pg' as const },
          { kicker: 'DA total', amount: daTotal, meta: 'UG DA + PG DA', tone: 'pg' as const },
          { kicker: 'Total Budget', amount: e?.totalBudget ?? 0, meta: 'Copy rem only (UG + PG)', tone: 'total' as const }
        ],
        bar: [
          { name: `UG rem · ${fmt(scheduleUg)}`, value: b?.budgetUg ?? 0, color: '#2563eb' },
          { name: `PG rem · ${fmt(schedulePg)}`, value: b?.budgetPg ?? 0, color: '#6d28d9' },
          { name: 'UG DA', value: daUg, color: '#ea580c' },
          { name: 'PG DA', value: daPg, color: '#d97706' },
          { name: 'DA total', value: daTotal, color: '#c2410c' },
          {
            name: `Copy rem total · ${fmt(scheduleUg + schedulePg)}`,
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
        pieCenter: rupees(e?.totalBudget ?? 0),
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
          { kicker: `UG rem · × ₹${ugRate}`, amount: b?.actualUg ?? 0, meta: `${fmt(evalUg)} copies`, tone: 'ug' as const },
          { kicker: `PG rem · × ₹${pgRate}`, amount: b?.actualPg ?? 0, meta: `${fmt(evalPg)} copies`, tone: 'pg' as const },
          { kicker: 'UG DA', amount: daUg, meta: `${fmt(evalUg)} ÷ ${ugDaUnit} × ₹${daRate}`, tone: 'ug' as const },
          { kicker: 'PG DA', amount: daPg, meta: `${fmt(evalPg)} ÷ ${pgDaUnit} × ₹${daRate}`, tone: 'pg' as const },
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
        pieCenter: rupees(e?.actualExpenditure ?? 0),
        pieSub: 'Actual',
        pieColors: ['#2563eb', '#6d28d9', '#ea580c', '#d97706']
      };
    }

    if (focus === 'paid') {
      const da = this.data()?.breakdown?.da ?? 0;
      const ta = this.data()?.breakdown?.ta ?? 0;
      const paidCopy = e?.totalPaid ?? 0;
      const daUg = b?.actualDaUg ?? 0;
      const daPg = b?.actualDaPg ?? 0;
      const formulaDa = b?.actualDa ?? daUg + daPg;
      const pending =
        e?.pendingPayment ?? Math.max(0, (e?.actualExpenditure ?? 0) - paidCopy);
      return {
        title: 'Total Paid · Expected DA vs Paid DA',
        sub: 'Expected DA = formula on evaluated copies (not paid). Paid DA / TA / Gross = from approved bills.',
        sections: [
          {
            title: 'Expected DA',
            hint: `Estimate · UG÷${ugDaUnit}×₹${daRate} · PG÷${pgDaUnit}×₹${daRate}`,
            pills: [
              { kicker: 'Expected UG DA', amount: daUg, meta: `copies ÷ ${ugDaUnit} × ₹${daRate}`, tone: 'ug' as const },
              { kicker: 'Expected PG DA', amount: daPg, meta: `copies ÷ ${pgDaUnit} × ₹${daRate}`, tone: 'pg' as const },
              { kicker: 'Expected DA total', amount: formulaDa, meta: 'Not paid · estimate only', tone: 'total' as const }
            ]
          },
          {
            title: 'Paid (from bills)',
            hint: 'Actually paid on approved payment bills',
            pills: [
              { kicker: 'Copy rem', amount: paidCopy, meta: `UG ${rupees(paidUg)} · PG ${rupees(paidPg)}`, tone: 'ug' as const },
              { kicker: 'Paid DA', amount: da, meta: 'From approved bills', tone: 'pg' as const },
              { kicker: 'Paid TA', amount: ta, meta: 'Travel allowance', tone: 'ug' as const },
              { kicker: 'Paid DA + TA', amount: da + ta, meta: 'Allowances paid', tone: 'pg' as const },
              { kicker: 'Gross paid', amount: gross, meta: 'Copy rem + Paid DA + TA', tone: 'total' as const }
            ]
          }
        ],
        pills: [],
        bar: [
          { name: 'Expected DA', value: formulaDa, color: '#ea580c' },
          { name: 'Paid DA', value: da, color: '#15803d' },
          { name: 'Paid TA', value: ta, color: '#ca8a04' },
          { name: 'Copy rem', value: paidCopy, color: '#16a34a' },
          { name: 'Gross paid', value: gross, color: '#7c3aed' }
        ],
        barCompare: [
          { name: 'Total Budget', value: e?.totalBudget ?? 0, color: '#1f4b7a' },
          { name: 'Actual Expenditure', value: e?.actualExpenditure ?? 0, color: '#6d28d9' },
          { name: 'Gross paid', value: gross, color: '#16a34a' },
          { name: 'Pending Payment', value: pending, color: '#b45309' }
        ],
        pie: [
          { name: 'UG rem', value: paidUg },
          { name: 'PG rem', value: paidPg },
          { name: 'Paid DA', value: da },
          { name: 'Paid TA', value: ta }
        ],
        pieCenter: rupees(gross),
        pieSub: 'Paid',
        pieColors: ['#2563eb', '#6d28d9', '#15803d', '#ca8a04']
      };
    }

    if (focus === 'pending') {
      return {
        title: 'Pending Payment',
        sub: 'Pending = Actual Expenditure − Approved paid copy rem (not Gross / DA-TA)',
        pills: [
          { kicker: 'Actual', amount: e?.actualExpenditure ?? 0, meta: 'Evaluated × rates', tone: 'ug' as const },
          { kicker: 'Paid copy rem', amount: e?.totalPaid ?? 0, meta: 'Approved bank payments', tone: 'pg' as const },
          { kicker: 'Pending', amount: e?.pendingPayment ?? 0, meta: 'Actual − Paid copy rem', tone: 'total' as const }
        ],
        bar: [
          { name: 'Actual', value: e?.actualExpenditure ?? 0, color: '#6d28d9' },
          { name: 'Paid', value: e?.totalPaid ?? 0, color: '#16a34a' },
          { name: 'Pending', value: e?.pendingPayment ?? 0, color: '#d97706' }
        ],
        pie: [
          { name: 'Paid', value: e?.totalPaid ?? 0 },
          { name: 'Pending', value: e?.pendingPayment ?? 0 }
        ],
        pieCenter: rupees(e?.actualExpenditure ?? 0),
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
        pieCenter: rupees(e?.budgetBalance ?? 0),
        pieSub: 'Balance',
        pieColors: ['#6d28d9', '#0f766e']
      };
    }

    // util
    return {
      title: 'Budget Utilization',
      sub: `Utilized ${e?.utilizationPct ?? 0}% · Actual ÷ Budget`,
      pills: [
        { kicker: 'Budget', amount: e?.totalBudget ?? 0, meta: '100%', tone: 'ug' as const },
        { kicker: 'Spent (Actual)', amount: e?.actualExpenditure ?? 0, meta: `${e?.utilizationPct ?? 0}%`, tone: 'pg' as const },
        { kicker: 'Remaining', amount: Math.max(0, e?.budgetBalance ?? 0), meta: `${Math.max(0, roundMoney(100 - (e?.utilizationPct ?? 0)))}%`, tone: 'total' as const }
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
        formatter: (p: any) => {
          const val = typeof p.value === 'number' && p.name !== 'Spent' && !String(d?.pieCenter || '').includes('%')
            ? rupees(p.value)
            : typeof p.value === 'number'
              ? rupees(p.value)
              : p.value;
          return `${p.name}<br/><b>${val}</b> (${p.percent}%)`;
        }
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

  protected closeSpendDetail(): void {
    this.spendFocus.set(null);
  }

  /** Budget vs Actual Expenditure */
  protected readonly budgetVsActualOptions = computed((): EChartsOption => {
    const e = this.expenditure();
    return spendBarOptions([
      { name: 'Budget', value: e?.totalBudget ?? 0, color: '#1f4b7a' },
      { name: 'Actual', value: e?.actualExpenditure ?? 0, color: '#6d28d9' }
    ]);
  });

  /** Actual vs Paid vs Pending — Paid includes copy rem + DA + TA. */
  protected readonly cashflowOptions = computed((): EChartsOption => {
    const e = this.expenditure();
    const paid = this.data()?.kpis?.grossAmount ?? 0;
    return spendBarOptions([
      { name: 'Actual', value: e?.actualExpenditure ?? 0, color: '#6d28d9' },
      { name: 'Paid', value: paid, color: '#16a34a' },
      { name: 'Pending', value: Math.max(0, (e?.actualExpenditure ?? 0) - paid), color: '#d97706' }
    ]);
  });

  /** Budget utilization donut */
  protected readonly utilizationOptions = computed((): EChartsOption => {
    const e = this.expenditure();
    const used = Math.max(0, e?.actualExpenditure ?? 0);
    const balance = Math.max(0, e?.budgetBalance ?? 0);
    const pctVal = e?.utilizationPct ?? 0;
    return {
      color: ['#6d28d9', '#cbd5e1'],
      tooltip: {
        trigger: 'item',
        formatter: (p: any) => `${p.name}<br/><b>${rupees(p.value)}</b> (${p.percent}%)`
      },
      legend: {
        bottom: 0,
        itemWidth: 8,
        itemHeight: 8,
        textStyle: { fontSize: 10 },
        data: ['Spent', 'Balance']
      },
      title: {
        text: `${pctVal}%`,
        subtext: 'Utilized',
        left: 'center',
        top: '34%',
        textStyle: { fontSize: 22, fontWeight: 700, color: '#1d2939' },
        subtextStyle: { fontSize: 11, color: '#667085' }
      },
      series: [
        {
          type: 'pie',
          radius: ['50%', '70%'],
          center: ['50%', '42%'],
          label: { show: false },
          data: [
            { name: 'Spent', value: used },
            { name: 'Balance', value: balance }
          ]
        }
      ]
    };
  });

  /** Live UG vs PG actual expenditure (evaluated × rates) */
  protected readonly ugPgSpendOptions = computed((): EChartsOption => {
    const b = this.expenditure()?.breakdown;
    const ug = b?.actualUg ?? 0;
    const pg = b?.actualPg ?? 0;
    const total = ug + pg;
    return {
      color: ['#2563eb', '#6d28d9'],
      tooltip: {
        trigger: 'item',
        formatter: (p: any) => `${p.name}<br/><b>${rupees(p.value)}</b> (${p.percent}%)`
      },
      legend: { bottom: 0, itemWidth: 8, itemHeight: 8, textStyle: { fontSize: 10 } },
      title: {
        text: rupees(total),
        subtext: 'Actual (UG+PG)',
        left: 'center',
        top: '36%',
        textStyle: { fontSize: 16, fontWeight: 700, color: '#1d2939' },
        subtextStyle: { fontSize: 11, color: '#667085' }
      },
      series: [
        {
          type: 'pie',
          radius: ['48%', '70%'],
          center: ['50%', '44%'],
          label: { show: false },
          data: [
            { name: `UG × ₹${this.expenditure()?.ugRate ?? 20}`, value: ug },
            { name: `PG × ₹${this.expenditure()?.pgRate ?? 25}`, value: pg }
          ]
        }
      ]
    };
  });

  protected readonly statusOptions = computed((): EChartsOption => {
    const rows = this.data()?.status ?? [];
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (p: any) => {
          const r = rows[p[0]?.dataIndex];
          return r ? `<b>${r.label}</b><br/>Examiners: ${fmt(r.examiners)}<br/>Net amount: ${rupees(r.amount)}` : '';
        }
      },
      legend: { top: 0, data: ['Examiners', 'Net amount (₹)'] },
      grid: { left: 50, right: 60, top: 40, bottom: 30 },
      xAxis: { type: 'category', data: rows.map((r) => r.label), axisLabel: { interval: 0 } },
      yAxis: [
        { type: 'value', name: 'Examiners', minInterval: 1 },
        { type: 'value', name: '₹', axisLabel: { fontWeight: 700, formatter: (v: number) => Math.round(v).toLocaleString('en-IN') } }
      ],
      series: [
        {
          name: 'Examiners',
          type: 'bar',
          barMaxWidth: 36,
          data: rows.map((r) => ({ value: r.examiners, itemStyle: { color: STATUS_COLORS[r.code] ?? '#64748b' } })),
          itemStyle: { borderRadius: [4, 4, 0, 0] },
          label: { show: true, position: 'top', formatter: (p: any) => fmt(p.value) }
        },
        {
          name: 'Net amount (₹)',
          type: 'line',
          yAxisIndex: 1,
          symbolSize: 9,
          data: rows.map((r) => r.amount),
          itemStyle: { color: '#1f4b7a' },
          lineStyle: { width: 2, type: 'dashed' }
        }
      ]
    };
  });

  protected readonly breakdownOptions = computed((): EChartsOption => {
    const b = this.data()?.breakdown;
    const items = [
      { name: 'Rem. UG', value: b?.remunerationUg ?? 0, color: '#2563eb' },
      { name: 'Rem. PG', value: b?.remunerationPg ?? 0, color: '#6d28d9' },
      { name: 'Paper', value: b?.paperSetter ?? 0, color: '#0f766e' },
      { name: 'DA', value: b?.da ?? 0, color: '#ea580c' },
      { name: 'TA', value: b?.ta ?? 0, color: '#f59e0b' },
      { name: 'TDS', value: b?.tds ?? 0, color: '#dc2626' },
      { name: 'TWF', value: b?.twf ?? 0, color: '#ef4444' },
      { name: 'Net', value: b?.netAmount ?? 0, color: '#16a34a' }
    ].filter((i) => i.value > 0);
    return spendBarOptions(items.length ? items : [{ name: '—', value: 0, color: '#94a3b8' }]);
  });

  protected readonly natureOptions = computed((): EChartsOption => {
    const rows = this.data()?.natures ?? [];
    const total = rows.reduce((n, r) => n + r.value, 0);
    return {
      color: PALETTE,
      tooltip: { trigger: 'item', formatter: (p: any) => `${p.name}: <b>${fmt(p.value)}</b> (${p.percent}%)` },
      legend: { type: 'scroll', bottom: 0 },
      title: {
        text: fmt(total),
        subtext: 'Examiners',
        left: 'center',
        top: '36%',
        textStyle: { fontSize: 20, fontWeight: 700, color: '#1d2939' },
        subtextStyle: { fontSize: 12, color: '#667085' }
      },
      series: [
        {
          type: 'pie',
          radius: ['50%', '72%'],
          center: ['50%', '45%'],
          label: { show: false },
          data: rows
        }
      ]
    };
  });

  protected readonly trendOptions = computed((): EChartsOption => {
    const days = this.data()?.days ?? [];
    return {
      tooltip: {
        trigger: 'axis',
        formatter: (p: any) => {
          const d = days[p[0]?.dataIndex];
          return d
            ? `<b>${d.date}</b><br/>Approved: ${fmt(d.examiners)} examiners<br/>Net: ${rupees(d.netAmount)}<br/>Cumulative: ${rupees(d.netCum)}`
            : '';
        }
      },
      legend: { top: 0, data: ['Net approved (day)', 'Cumulative'] },
      grid: { left: 60, right: 20, top: 40, bottom: 40 },
      xAxis: { type: 'category', data: days.map((d) => d.date) },
      yAxis: { type: 'value', axisLabel: { fontWeight: 700, formatter: (v: number) => Math.round(v).toLocaleString('en-IN') } },
      series: [
        {
          name: 'Net approved (day)',
          type: 'bar',
          barMaxWidth: 28,
          data: days.map((d) => d.netAmount),
          itemStyle: { color: '#93c5fd', borderRadius: [4, 4, 0, 0] }
        },
        {
          name: 'Cumulative',
          type: 'line',
          smooth: true,
          symbolSize: 8,
          data: days.map((d) => d.netCum),
          itemStyle: { color: '#16a34a' },
          areaStyle: { opacity: 0.1 }
        }
      ]
    };
  });

  protected readonly topSubjects = computed(() => (this.data()?.subjects ?? []).slice(0, TOP_SUBJECTS));
  protected readonly hiddenSubjects = computed(() => Math.max((this.data()?.subjects.length ?? 0) - TOP_SUBJECTS, 0));

  protected readonly subjectOptions = computed((): EChartsOption => {
    const rows = this.topSubjects();
    const selected = this.subject();
    const fade = (label: string) => (selected && label !== selected ? 0.35 : 1);
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (p: any) => {
          const r = rows[p[0]?.dataIndex];
          return r
            ? `<b>${r.label}</b><br/>Examiners: ${fmt(r.examiners)}<br/>Copies: ${fmt(r.copies)}<br/>Gross: ${rupees(r.grossAmount)}<br/>Net: ${rupees(r.netAmount)}`
            : '';
        }
      },
      legend: { top: 0, data: ['Net payable (₹)', 'Copies'] },
      grid: { left: 60, right: 60, top: 40, bottom: 100 },
      xAxis: {
        type: 'category',
        data: rows.map((r) => r.label),
        axisLabel: { rotate: 35, interval: 0, width: 120, overflow: 'truncate' }
      },
      yAxis: [
        { type: 'value', name: '₹', axisLabel: { fontWeight: 700, formatter: (v: number) => Math.round(v).toLocaleString('en-IN') } },
        { type: 'value', name: 'Copies', axisLabel: { fontWeight: 700, formatter: (v: number) => Math.round(v).toLocaleString('en-IN') } }
      ],
      series: [
        {
          name: 'Net payable (₹)',
          type: 'bar',
          barMaxWidth: 32,
          data: rows.map((r) => ({ value: r.netAmount, itemStyle: { color: '#16a34a', opacity: fade(r.label) } })),
          itemStyle: { color: '#16a34a', borderRadius: [4, 4, 0, 0] }
        },
        {
          name: 'Copies',
          type: 'line',
          yAxisIndex: 1,
          symbolSize: 8,
          data: rows.map((r) => r.copies),
          itemStyle: { color: '#1f4b7a' }
        }
      ]
    };
  });

  protected readonly selectedSubject = computed(() => {
    const s = this.subject();
    return s ? (this.data()?.subjects.find((r) => r.label === s) ?? null) : null;
  });

  constructor() {
    effect(() => {
      const year = this.year();
      untracked(() => this.load(year));
    });
  }

  protected onSubjectClick(e: EChartClick): void {
    if (!e.name) return;
    this.subject.set(e.name === this.subject() ? null : e.name);
  }

  protected clearSubject(): void {
    this.subject.set(null);
  }

  protected pct(part: number, whole: number): string {
    return pct(part, whole);
  }

  private load(year: string): void {
    if (!year) return;
    this.sub?.unsubscribe();
    this.loading.set(true);
    this.error.set('');
    this.subject.set(null);
    this.spendFocus.set('budget');
    this.sub = this.http
      .get<RemunerationResponse>(`${environment.apiUrl}/dashboard/vc-remuneration`, { params: new HttpParams().set('year', year) })
      .subscribe({
        next: (res) => {
          this.data.set(res);
          this.loading.set(false);
        },
        error: () => {
          this.data.set(null);
          this.loading.set(false);
          this.error.set('Could not load remuneration data.');
        }
      });
  }
}

function roundMoney(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/** Horizontal spend bars — room for Y labels; tiny bars get outside labels so text isn't clipped. */
function spendBarOptions(items: { name: string; value: number; color: string }[]): EChartsOption {
  return horizontalBarOptions(items, (v) => rupees(v), (v) => rupees(v));
}

function horizontalBarOptions(
  items: { name: string; value: number; color: string }[],
  tipFmt: (v: number) => string,
  labelFmt: (v: number) => string
): EChartsOption {
  const max = Math.max(...items.map((i) => i.value), 1);
  return {
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (p: any) => `${p[0]?.name}<br/><b>${tipFmt(Number(p[0]?.value ?? 0))}</b>`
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
      axisLabel: {
        fontSize: 11,
        fontWeight: 600,
        color: '#344054',
        margin: 8
      },
      data: items.map((i) => i.name)
    },
    series: [
      {
        type: 'bar',
        barMaxWidth: 18,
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
            formatter: () => labelFmt(i.value)
          }
        }))
      }
    ]
  };
}
