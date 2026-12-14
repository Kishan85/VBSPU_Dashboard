import { DecimalPipe } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import type { EChartsOption } from 'echarts';
import { environment } from '../../../../environments/environment';
import { EchartDirective, EChartClick } from '../../components/echart/echart.directive';
import { DashboardStore } from '../../data/dashboard-store.service';
import { VcNodalComponent } from './vc-nodal.component';
import { VcCollegesComponent } from './vc-colleges.component';
import { VcRemunerationComponent } from './vc-remuneration.component';
interface PipelineStages {
  barcodeCoded: number;
  allotted: number;
  receivedAfterEval: number;
  flap: { scannedImported: number; available: boolean };
  omr: { scannedImported: number };
  award: { scannedImported: number };
}

interface BreakdownRow {
  label: string;
  lots?: number;
  coded: number;
  allotted: number;
  received: number;
  lotNo?: string | null;
  paperCode?: string | null;
  paperName?: string | null;
  evaluatorCode?: string | null;
  evaluatorName?: string | null;
  dateAllot?: string | null;
  dateRece?: string | null;
}

interface BreakdownResponse {
  drill: 'course' | 'subject' | 'lot';
  totals: { coded: number; allotted: number; received: number };
  rows: BreakdownRow[];
}

interface TrendResponse {
  days: { date: string; coded: number; checked: number; codedCum: number; checkedCum: number }[];
}

interface AttendanceSummary {
  totalAttendance: number;
  totalPresent: number;
  totalAbsent: number;
  totalVerified: number;
  totalDeclined: number;
}

interface VcSummary {
  year: string;
  database: string;
  stats: { totalStudents: number; affiliatedColleges: number; collegeDistricts: number };
  collegesByDistrict: { name: string; colleges: number }[];
  attendance: AttendanceSummary;
}

interface Kpi {
  label: string;
  value: number;
  hint: string;
  tone: 'blue' | 'green' | 'amber' | 'red' | 'violet';
  link?: string;
}

const COLORS = {
  received: '#16a34a',
  pending: '#f59e0b',
  notAllotted: '#ef4444',
  blue: '#1f4b7a'
};

const TOP_BARS = 15;

type VcTab = 'evaluation' | 'remuneration' | 'nodal' | 'colleges';

const TABS: { id: VcTab; label: string; hint: string; icon: string }[] = [
  { id: 'evaluation', label: 'Attendance & Copy Verification', hint: 'pipeline · course · subject · lots', icon: 'E' },
  { id: 'remuneration', label: 'Examiner Remuneration', hint: 'payments · approval · subject-wise', icon: '₹' },
  { id: 'nodal', label: 'Nodal Centre Copy Count', hint: 'copies per nodal / exam centre', icon: 'N' },
  { id: 'colleges', label: 'Colleges', hint: 'govt · semi-govt · private', icon: 'C' }
];

/** VC drill-down: university KPIs → evaluation by course → subject → lots, plus attendance. */
@Component({
  selector: 'app-vc-drilldown',
  imports: [RouterLink, FormsModule, DecimalPipe, EchartDirective, VcRemunerationComponent, VcNodalComponent, VcCollegesComponent],
  templateUrl: './vc-drilldown.component.html',
  styleUrl: './vc-drilldown.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class VcDrilldownComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly store = inject(DashboardStore);
  private readonly route = inject(ActivatedRoute);

  protected readonly tabs = TABS;
  protected readonly tab = signal<VcTab>(readTab(this.route.snapshot.queryParamMap.get('tab')));
  protected readonly years = signal<string[]>([]);
  protected readonly year = signal('');
  protected readonly level = signal<'all' | 'ug' | 'pg'>('all');

  protected readonly stages = signal<PipelineStages | null>(null);
  protected readonly summary = signal<VcSummary | null>(null);
  protected readonly attendance = computed(() => this.summary()?.attendance ?? null);
  protected readonly courseBreakdown = signal<BreakdownResponse | null>(null);
  protected readonly subjectBreakdown = signal<BreakdownResponse | null>(null);
  protected readonly lotBreakdown = signal<BreakdownResponse | null>(null);
  protected readonly trend = signal<TrendResponse | null>(null);
  protected readonly trendMode = signal<'cumulative' | 'daily'>('cumulative');

  protected readonly course = signal<string | null>(null);
  protected readonly subject = signal<string | null>(null);

  protected readonly loading = signal(true);
  protected readonly courseLoading = signal(false);
  protected readonly subjectLoading = signal(false);
  protected readonly lotLoading = signal(false);
  protected readonly trendLoading = signal(false);
  protected readonly error = signal('');

  protected readonly kpis = computed((): Kpi[] => {
    const s = this.stages();
    const live = this.summary();
    const a = this.attendance();
    const coded = s?.barcodeCoded ?? 0;
    const allotted = s?.allotted ?? 0;
    const received = s?.receivedAfterEval ?? 0;
    return [
      {
        label: 'Total students',
        value: live?.stats.totalStudents ?? 0,
        hint: `registered · session ${this.year()}`,
        tone: 'blue',
        link: '/student-academic'
      },
      {
        label: 'Affiliated colleges',
        value: live?.stats.affiliatedColleges ?? 0,
        hint: `${live?.stats.collegeDistricts ?? 0} districts`,
        tone: 'violet',
        link: '/affiliation-colleges'
      },
      { label: 'Copies coded', value: coded, hint: 'barcode lots', tone: 'blue', link: '/copy-scan-status' },
      {
        label: 'Allotted',
        value: allotted,
        hint: `${pct(allotted, coded)} of coded`,
        tone: 'green',
        link: '/copy-scan-status'
      },
      {
        label: 'Evaluated (received)',
        value: received,
        hint: `${pct(received, allotted)} of allotted`,
        tone: 'green',
        link: '/copy-scan-status'
      },
      {
        label: 'Pending with evaluator',
        value: Math.max(allotted - received, 0),
        hint: 'allotted, not received',
        tone: 'amber',
        link: '/copy-scan-status'
      },
      {
        label: 'Not yet allotted',
        value: Math.max(coded - allotted, 0),
        hint: 'coded, no evaluator',
        tone: 'red',
        link: '/copy-scan-status'
      },
      {
        label: 'Copies Verified',
        value: a?.totalPresent ?? 0,
        hint: a ? `${pct(a.totalPresent, a.totalAttendance)} of ${fmt(a.totalAttendance)}` : '—',
        tone: 'violet',
        link: '/attendance-verification-summary'
      }
    ];
  });

  protected readonly funnelOptions = computed((): EChartsOption => {
    const s = this.stages();
    const colors = ['#1f4b7a', '#2563eb', '#16a34a', '#ea580c', '#f59e0b', '#dc2626'];
    const names = ['Barcode coded', 'Allotted', 'Received', 'Flap scanned', 'OMR scanned', 'Award scanned'];
    const values = s
      ? [
          s.barcodeCoded,
          s.allotted,
          s.receivedAfterEval,
          s.flap.available ? s.flap.scannedImported : 0,
          s.omr.scannedImported,
          s.award.scannedImported
        ]
      : [];
    return {
      tooltip: {
        trigger: 'axis',
        formatter: (params: any) => {
          const p = params[0];
          if (!p) return '';
          const base = values[0] || 0;
          return `${p.name}<br/><b>${fmt(p.value)}</b>${p.dataIndex ? ` (${pct(p.value, base)} of coded)` : ''}`;
        }
      },
      grid: { left: 64, right: 32, top: 40, bottom: 36 },
      xAxis: {
        type: 'category',
        data: names,
        boundaryGap: false,
        axisLabel: {
          interval: 0,
          fontWeight: 600,
          width: 70,
          overflow: 'break',
          color: (_: any, i?: number) => colors[i ?? 0]
        } as any
      },
      yAxis: { type: 'value', axisLabel: { formatter: (v: number) => shortNum(v) } },
      visualMap: {
        show: false,
        dimension: 0,
        pieces: colors.map((color, i) => ({ gt: i - 1, lte: i, color }))
      },
      series: [
        {
          type: 'line',
          smooth: 0.3,
          symbol: 'circle',
          symbolSize: 12,
          lineStyle: { width: 4 },
          areaStyle: { opacity: 0.12 },
          data: values.map((value, i) => ({
            value,
            itemStyle: { color: colors[i], borderColor: '#fff', borderWidth: 2 },
            label: { color: colors[i] }
          })),
          label: { show: true, position: 'top', fontWeight: 700, fontSize: 12, formatter: (p: any) => fmt(p.value) }
        }
      ]
    };
  });

  protected readonly attendanceOptions = computed((): EChartsOption => {
    const a = this.attendance();
    return donut('Attendance', [
      { name: 'Present', value: a?.totalPresent ?? 0, itemStyle: { color: COLORS.received } },
      { name: 'Absent', value: a?.totalAbsent ?? 0, itemStyle: { color: COLORS.notAllotted } }
    ]);
  });

  protected readonly verificationOptions = computed((): EChartsOption => {
    const a = this.attendance();
    const pending = a ? Math.max(a.totalAttendance - a.totalVerified - a.totalDeclined, 0) : 0;
    return donut('Verification', [
      { name: 'Verified', value: a?.totalVerified ?? 0, itemStyle: { color: COLORS.blue } },
      { name: 'Declined', value: a?.totalDeclined ?? 0, itemStyle: { color: COLORS.notAllotted } },
      { name: 'Not verified', value: pending, itemStyle: { color: '#cbd5e1' } }
    ]);
  });

  /** Course whose subjects are charted: the clicked course, else the course with most copies. */
  protected readonly subjectScope = computed(() => this.course() ?? this.courseBreakdown()?.rows[0]?.label ?? null);

  protected readonly scopeLabel = computed(() => {
    if (this.subject()) return `${this.course()} › ${this.subject()}`;
    return this.course() ?? 'University';
  });

  protected readonly trendOptions = computed((): EChartsOption => {
    const days = this.trend()?.days ?? [];
    const cumulative = this.trendMode() === 'cumulative';
    const zoom = days.length > 31;
    return {
      tooltip: { trigger: 'axis', valueFormatter: (v: any) => fmt(Number(v)) },
      legend: { top: 0, data: ['Code', 'Copy checked'] },
      grid: { left: 70, right: 30, top: 40, bottom: zoom ? 70 : 40 },
      xAxis: { type: 'category', boundaryGap: !cumulative, data: days.map((d) => d.date), name: 'Date', nameLocation: 'middle', nameGap: 28 },
      yAxis: { type: 'value', name: 'Copies', axisLabel: { formatter: (v: number) => shortNum(v) } },
      dataZoom: zoom ? [{ type: 'inside' }, { type: 'slider', height: 18, bottom: 12 }] : [],
      series: [
        {
          name: 'Code',
          type: cumulative ? 'line' : 'bar',
          smooth: true,
          symbolSize: 6,
          data: days.map((d) => (cumulative ? d.codedCum : d.coded)),
          itemStyle: { color: COLORS.blue },
          areaStyle: cumulative ? { opacity: 0.08 } : undefined
        },
        {
          name: 'Copy checked',
          type: cumulative ? 'line' : 'bar',
          smooth: true,
          symbolSize: 6,
          data: days.map((d) => (cumulative ? d.checkedCum : d.checked)),
          itemStyle: { color: COLORS.received },
          areaStyle: cumulative ? { opacity: 0.12 } : undefined
        }
      ]
    };
  });

  protected readonly courseOptions = computed((): EChartsOption =>
    tcChOptions((this.courseBreakdown()?.rows ?? []).slice(0, TOP_BARS), this.course(), 'Course')
  );

  protected readonly subjectOptions = computed((): EChartsOption =>
    tcChOptions((this.subjectBreakdown()?.rows ?? []).slice(0, TOP_BARS), this.subject(), 'Subject')
  );

  protected readonly hiddenCourses = computed(() => Math.max((this.courseBreakdown()?.rows.length ?? 0) - TOP_BARS, 0));
  protected readonly hiddenSubjects = computed(() => Math.max((this.subjectBreakdown()?.rows.length ?? 0) - TOP_BARS, 0));

  ngOnInit(): void {
    this.http
      .get<{ years: string[]; defaultYear: string }>(`${environment.apiUrl}/dashboard/copy-scan-status/filters`)
      .subscribe({
        next: (res) => {
          this.years.set(res.years ?? []);
          const shared = this.store.year();
          this.year.set(res.years?.includes(shared) ? shared : res.defaultYear || res.years?.[0] || '');
          this.loadAll();
          this.loadSummary();
        },
        error: () => {
          this.loading.set(false);
          this.error.set('Could not load filters.');
        }
      });
  }

  protected setTab(tab: VcTab): void {
    if (tab === this.tab()) return;
    this.tab.set(tab);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab: tab === 'evaluation' ? null : tab },
      queryParamsHandling: 'merge',
      replaceUrl: true
    });
  }

  protected onYearChange(value: string): void {
    this.year.set(value);
    this.store.setYear(value);
    this.summary.set(null);
    this.resetDrill();
    this.loadAll();
    this.loadSummary();
  }

  protected onLevelChange(value: 'all' | 'ug' | 'pg'): void {
    this.level.set(value);
    this.resetDrill();
    this.loadAll();
  }

  protected onCourseClick(e: EChartClick): void {
    if (!e.name || e.name === this.course()) return;
    this.course.set(e.name);
    this.subject.set(null);
    this.lotBreakdown.set(null);
    this.loadSubjects();
    this.loadTrend();
  }

  protected onSubjectClick(e: EChartClick): void {
    if (!e.name) return;
    const scope = this.subjectScope();
    if (!scope) return;
    if (!this.course()) this.course.set(scope);
    this.subject.set(e.name);
    this.loadLots();
    this.loadTrend();
  }

  protected setTrendMode(mode: 'cumulative' | 'daily'): void {
    this.trendMode.set(mode);
  }

  protected onFunnelClick(): void {
    this.router.navigate(['/copy-scan-status']);
  }

  protected goToUniversity(): void {
    if (!this.course()) return;
    this.resetDrill();
    this.loadSubjects();
    this.loadTrend();
  }

  protected goToCourse(): void {
    if (!this.subject()) return;
    this.subject.set(null);
    this.lotBreakdown.set(null);
    this.loadTrend();
  }

  protected pct(part: number, whole: number): string {
    return pct(part, whole);
  }

  private resetDrill(): void {
    this.course.set(null);
    this.subject.set(null);
    this.lotBreakdown.set(null);
  }

  private params(): HttpParams {
    return new HttpParams().set('year', this.year()).set('level', this.level());
  }

  private loadAll(): void {
    this.loading.set(true);
    this.error.set('');
    this.http.get<{ stages: PipelineStages }>(`${environment.apiUrl}/dashboard/copy-scan-status`, { params: this.params() }).subscribe({
      next: (res) => {
        this.stages.set(res.stages ?? null);
        this.loading.set(false);
      },
      error: () => {
        this.stages.set(null);
        this.loading.set(false);
        this.error.set('Could not load evaluation pipeline.');
      }
    });
    this.loadTrend();
    this.courseLoading.set(true);
    this.fetchBreakdown(null, null).subscribe({
      next: (res) => {
        this.courseBreakdown.set(res);
        this.courseLoading.set(false);
        this.loadSubjects();
      },
      error: () => {
        this.courseBreakdown.set(null);
        this.courseLoading.set(false);
        this.error.set('Could not load course-wise data.');
      }
    });
  }

  private loadSubjects(): void {
    const scope = this.subjectScope();
    if (!scope) {
      this.subjectBreakdown.set(null);
      return;
    }
    this.subjectLoading.set(true);
    this.fetchBreakdown(scope, null).subscribe({
      next: (res) => {
        this.subjectBreakdown.set(res);
        this.subjectLoading.set(false);
      },
      error: () => {
        this.subjectBreakdown.set(null);
        this.subjectLoading.set(false);
      }
    });
  }

  private loadLots(): void {
    this.lotLoading.set(true);
    this.fetchBreakdown(this.course(), this.subject()).subscribe({
      next: (res) => {
        this.lotBreakdown.set(res);
        this.lotLoading.set(false);
      },
      error: () => {
        this.lotBreakdown.set(null);
        this.lotLoading.set(false);
      }
    });
  }

  private loadTrend(): void {
    this.trendLoading.set(true);
    this.http
      .get<TrendResponse>(`${environment.apiUrl}/dashboard/copy-scan-status/trend`, {
        params: this.drillParams(this.course(), this.subject())
      })
      .subscribe({
        next: (res) => {
          this.trend.set(res);
          this.trendLoading.set(false);
        },
        error: () => {
          this.trend.set(null);
          this.trendLoading.set(false);
        }
      });
  }

  private fetchBreakdown(course: string | null, subject: string | null) {
    return this.http.get<BreakdownResponse>(`${environment.apiUrl}/dashboard/copy-scan-status/breakdown`, {
      params: this.drillParams(course, subject)
    });
  }

  private drillParams(course: string | null, subject: string | null): HttpParams {
    let params = this.params();
    if (course) params = params.set('course', course);
    if (course && subject) params = params.set('subject', subject);
    return params;
  }

  private loadSummary(): void {
    const year = this.year();
    this.http
      .get<VcSummary>(`${environment.apiUrl}/dashboard/vc-summary`, { params: new HttpParams().set('year', year) })
      .subscribe({
        next: (res) => {
          if (this.year() === year) this.summary.set(res);
        },
        error: () => {
          if (this.year() === year) this.summary.set(null);
        }
      });
  }
}

function donut(name: string, data: { name: string; value: number; itemStyle: { color: string } }[]): EChartsOption {
  const total = data.reduce((n, d) => n + d.value, 0);
  return {
    tooltip: { trigger: 'item', formatter: (p: any) => `${p.name}: <b>${fmt(p.value)}</b> (${p.percent}%)` },
    legend: { bottom: 0 },
    title: {
      text: fmt(total),
      subtext: name,
      left: 'center',
      top: '36%',
      textStyle: { fontSize: 18, fontWeight: 700, color: '#1d2939' },
      subtextStyle: { fontSize: 12, color: '#667085' }
    },
    series: [
      {
        type: 'pie',
        radius: ['52%', '74%'],
        center: ['50%', '45%'],
        label: { show: false },
        data
      }
    ]
  };
}

/** Grouped columns: total copies (TC) vs checked (Ch); the selected category stays bright. */
function tcChOptions(rows: BreakdownRow[], selected: string | null, axisName: string): EChartsOption {
  const fade = (label: string) => (selected && label !== selected ? 0.35 : 1);
  return {
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (params: any) => {
        const r = rows[params[0]?.dataIndex];
        if (!r) return '';
        return [
          `<b>${r.label}</b>`,
          `Total copies (TC): ${fmt(r.coded)}`,
          `Checked (Ch): ${fmt(r.received)} (${pct(r.received, r.coded)})`,
          `With evaluator: ${fmt(Math.max(r.allotted - r.received, 0))}`,
          `Not allotted: ${fmt(Math.max(r.coded - r.allotted, 0))}`
        ].join('<br/>');
      }
    },
    legend: { top: 0, data: ['Total copies (TC)', 'Checked (Ch)'] },
    grid: { left: 60, right: 20, top: 40, bottom: 90 },
    xAxis: {
      type: 'category',
      data: rows.map((r) => r.label),
      name: axisName,
      nameLocation: 'middle',
      nameGap: 76,
      axisLabel: { rotate: 35, interval: 0, width: 110, overflow: 'truncate' }
    },
    yAxis: { type: 'value', axisLabel: { formatter: (v: number) => shortNum(v) } },
    series: [
      {
        name: 'Total copies (TC)',
        type: 'bar',
        barMaxWidth: 26,
        data: rows.map((r) => ({ value: r.coded, itemStyle: { color: COLORS.blue, opacity: fade(r.label) } })),
        itemStyle: { color: COLORS.blue, borderRadius: [4, 4, 0, 0] }
      },
      {
        name: 'Checked (Ch)',
        type: 'bar',
        barMaxWidth: 26,
        data: rows.map((r) => ({ value: r.received, itemStyle: { color: COLORS.received, opacity: fade(r.label) } })),
        itemStyle: { color: COLORS.received, borderRadius: [4, 4, 0, 0] },
        label: {
          show: rows.length <= 12,
          position: 'top',
          fontSize: 10,
          formatter: (p: any) => pct(rows[p.dataIndex]?.received ?? 0, rows[p.dataIndex]?.coded ?? 0)
        }
      }
    ]
  };
}

function readTab(raw: string | null): VcTab {
  return TABS.some((t) => t.id === raw) ? (raw as VcTab) : 'evaluation';
}

function shortNum(v: number): string {
  if (v >= 100000) return `${Math.round(v / 10000) / 10}L`;
  if (v >= 1000) return `${Math.round(v / 100) / 10}K`;
  return String(v);
}

function pct(part: number, whole: number): string {
  if (!whole) return '—';
  return `${Math.round((part / whole) * 1000) / 10}%`;
}

function fmt(n: number): string {
  return new Intl.NumberFormat('en-IN').format(n || 0);
}
