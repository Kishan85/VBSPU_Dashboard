import { HttpClient, HttpParams } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  signal,
  untracked
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { EChartsOption } from 'echarts';
import { Subscription } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { EchartDirective, EChartClick } from '../../components/echart/echart.directive';
import { fmt, pct, shortIndian } from './vc-charts';


interface ExamCentre {
  code: string;
  name: string | null;
  copies: number;
  colleges: number;
}

interface NodalCentre {
  code: string;
  name: string | null;
  copies: number;
  centres: number;
  papers: number;
  examCentres: ExamCentre[];
}

interface NodalResponse {
  year: string;
  available: boolean;
  dates: string[];
  examDate: string | null;
  summary: { nodalCentres: number; totalCopies: number; totalCentres: number; papers: number };
  nodalCentres: NodalCentre[];
}

const TOP_CENTRES = 20;
/** How many bars fit without scrolling on a typical phone width. */
const MOBILE_VISIBLE_BARS = 8;

/** VC drill-down section: copies per nodal centre for an exam date, drilling into its exam centres. */
@Component({
  selector: 'app-vc-nodal',
  imports: [RouterLink, EchartDirective],
  templateUrl: './vc-nodal.component.html',
  styleUrl: './vc-section.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class VcNodalComponent {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private sub?: Subscription;

  readonly year = input.required<string>();

  protected readonly data = signal<NodalResponse | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly nodal = signal<string | null>(null);

  protected readonly fmt = fmt;

  protected readonly kpis = computed(() => {
    const s = this.data()?.summary;
    return [
      {
        key: 'nodal' as const,
        label: 'Nodal centres',
        value: fmt(s?.nodalCentres ?? 0),
        hint: 'mapped centres',
        tone: 'blue'
      },
      {
        key: 'centres' as const,
        label: 'Exam centres',
        value: fmt(s?.totalCentres ?? 0),
        hint: 'under nodal centres',
        tone: 'violet'
      },
      {
        key: 'copies' as const,
        label: 'Copies',
        value: fmt(s?.totalCopies ?? 0),
        hint: 'answer copies this date',
        tone: 'green'
      },
      {
        key: 'papers' as const,
        label: 'Papers',
        value: fmt(s?.papers ?? 0),
        hint: 'distinct papers',
        tone: 'amber'
      }
    ];
  });

  protected readonly allNodal = computed(() => this.data()?.nodalCentres ?? []);
  protected readonly narrowScreen = signal(
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 900px)').matches : false
  );

  protected readonly nodalOptions = computed((): EChartsOption => {
    const rows = this.allNodal();
    const total = this.data()?.summary.totalCopies ?? 0;
    const selected = this.nodal();
    const count = rows.length;
    const narrow = this.narrowScreen();
    const needsZoom = count > (narrow ? MOBILE_VISIBLE_BARS : 22);
    const zoomEnd = needsZoom ? Math.min(100, Math.round((MOBILE_VISIBLE_BARS / Math.max(count, 1)) * 100)) : 100;
    const labelRotate = narrow ? (count > 12 ? 50 : 40) : 28;
    const labelWidth = narrow ? 64 : 118;
    const labelSize = narrow ? 8 : 10;
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (p: any) => {
          const r = rows[p[0]?.dataIndex];
          return r
            ? `<b>${r.name ?? r.code}</b><br/>Copies: ${fmt(r.copies)} (${pct(r.copies, total)})<br/>Exam centres: ${fmt(r.centres)}<br/>Papers: ${fmt(r.papers)}`
            : '';
        }
      },
      grid: { left: 8, right: 12, top: 36, bottom: needsZoom || narrow ? 54 : 12, containLabel: true },
      dataZoom:
        needsZoom || narrow
          ? [
              {
                type: 'inside',
                xAxisIndex: 0,
                filterMode: 'none',
                zoomOnMouseWheel: false,
                moveOnMouseMove: true,
                start: 0,
                end: zoomEnd
              },
              {
                type: 'slider',
                xAxisIndex: 0,
                height: 18,
                bottom: 6,
                start: 0,
                end: zoomEnd,
                brushSelect: false,
                handleSize: 18,
                showDetail: false,
                borderColor: '#d0d5dd',
                fillerColor: 'rgba(31, 75, 122, 0.18)',
                dataBackground: { lineStyle: { color: '#98a2b3' }, areaStyle: { color: '#eef2f6' } }
              }
            ]
          : undefined,
      xAxis: {
        type: 'category',
        data: rows.map((r) => r.name ?? r.code),
        axisTick: { alignWithLabel: true },
        axisLabel: {
          interval: 0,
          rotate: labelRotate,
          width: labelWidth,
          overflow: 'truncate',
          fontSize: labelSize,
          fontWeight: 600,
          color: '#344054'
        }
      },
      yAxis: {
        type: 'value',
        name: 'Copies',
        nameLocation: 'end',
        nameGap: 14,
        nameTextStyle: { align: 'left', color: '#667085', fontSize: 11, fontWeight: 600 },
        minInterval: 1,
        splitLine: { lineStyle: { color: '#eef2f6' } },
        axisLabel: { fontWeight: 700, formatter: (v: number) => shortIndian(v) }
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: narrow ? 24 : 36,
          data: rows.map((r) => ({
            value: r.copies,
            itemStyle: { color: '#1f4b7a', opacity: selected && (r.name ?? r.code) !== selected ? 0.35 : 1 }
          })),
          itemStyle: { borderRadius: [4, 4, 0, 0] },
          label: {
            show: true,
            position: 'top',
            fontSize: labelSize,
            fontWeight: 700,
            color: '#101828',
            formatter: (p: any) => fmt(p.value)
          }
        }
      ]
    };
  });

  protected readonly selectedNodal = computed(() => {
    const n = this.nodal();
    return n ? (this.data()?.nodalCentres.find((r) => (r.name ?? r.code) === n) ?? null) : null;
  });

  protected readonly centreOptions = computed((): EChartsOption => {
    const rows = (this.selectedNodal()?.examCentres ?? []).slice(0, TOP_CENTRES);
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (p: any) => {
          const r = rows[p[0]?.dataIndex];
          return r ? `<b>${r.code} – ${r.name ?? ''}</b><br/>Copies: ${fmt(r.copies)}<br/>Colleges: ${fmt(r.colleges)}` : '';
        }
      },
      grid: { left: 210, right: 50, top: 10, bottom: 20 },
      xAxis: { type: 'value', axisLabel: { formatter: (v: number) => shortIndian(v) } },
      yAxis: {
        type: 'category',
        inverse: true,
        data: rows.map((r) => `${r.code} – ${r.name ?? ''}`),
        axisLabel: { width: 195, overflow: 'truncate' }
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 18,
          data: rows.map((r) => r.copies),
          itemStyle: { color: '#16a34a', borderRadius: [0, 4, 4, 0] },
          label: { show: true, position: 'right', formatter: (p: any) => fmt(p.value) }
        }
      ]
    };
  });

  protected readonly centreChartHeight = computed(() =>
    Math.max(220, Math.min(this.selectedNodal()?.examCentres.length ?? 0, TOP_CENTRES) * 26 + 40)
  );

  constructor() {
    effect(() => {
      const year = this.year();
      untracked(() => this.load(year, null));
    });

    if (typeof window !== 'undefined') {
      const mq = window.matchMedia('(max-width: 900px)');
      const sync = () => this.narrowScreen.set(mq.matches);
      sync();
      mq.addEventListener('change', sync);
      this.destroyRef.onDestroy(() => mq.removeEventListener('change', sync));
    }
  }

  protected onDateChange(value: string): void {
    this.load(this.year(), value);
  }

  protected onNodalClick(e: EChartClick): void {
    if (!e.name) return;
    this.nodal.set(e.name === this.nodal() ? null : e.name);
  }

  protected clearNodal(): void {
    this.nodal.set(null);
  }

  /** Open full Nodal Centre report for the selected exam date. */
  protected onKpiClick(): void {
    const examDate = this.data()?.examDate;
    void this.router.navigate(['/nodal-centre-copy-count'], {
      queryParams: examDate ? { examDate } : {}
    });
  }

  protected displayDate(iso: string): string {
    const [y, m, d] = iso.split('-');
    return d && m && y ? `${d}/${m}/${y}` : iso;
  }

  private load(year: string, examDate: string | null): void {
    if (!year) return;
    this.sub?.unsubscribe();
    this.loading.set(true);
    this.error.set('');
    this.nodal.set(null);
    let params = new HttpParams().set('year', year);
    if (examDate) params = params.set('examDate', examDate);
    this.sub = this.http.get<NodalResponse>(`${environment.apiUrl}/dashboard/vc-nodal`, { params }).subscribe({
      next: (res) => {
        this.data.set(res);
        this.loading.set(false);
      },
      error: () => {
        this.data.set(null);
        this.loading.set(false);
        this.error.set('Could not load nodal centre copy count.');
      }
    });
  }
}
