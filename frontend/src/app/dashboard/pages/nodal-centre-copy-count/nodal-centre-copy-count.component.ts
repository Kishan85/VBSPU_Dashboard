import { DecimalPipe } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { environment } from '../../../../environments/environment';
import { defaultExamDate, upcomingExamDates } from '../../data/exam-dates';
import { buildAnnexureHtml, buildReportPdfHtml, printHtml } from './nodal-centre-print';

interface Paper {
  paperCode: string;
  subject: string | null;
  paperName: string | null;
  copies: number;
}

interface ExamCentre {
  examCenterCode: string;
  examCentre: string | null;
  copies: number;
  colleges: number;
  papers: Paper[];
}

interface NodalCentre {
  sno: number;
  nodalCentreCode: string;
  nodalCentre: string | null;
  mapped: boolean;
  totalCopies: number;
  totalCentres: number;
  centres: ExamCentre[];
  papers: Paper[];
}

interface ReportSummary {
  nodalCentres: number;
  totalCopies: number;
  totalCentres: number;
  papers: number;
}

interface FiltersResponse {
  dates: string[];
  defaultSessionId: number;
}

interface ReportResponse {
  examDate: string;
  sessionId: number;
  summary: ReportSummary;
  nodalCentres: NodalCentre[];
}

const EMPTY_SUMMARY: ReportSummary = { nodalCentres: 0, totalCopies: 0, totalCentres: 0, papers: 0 };

/** Nodal Centre Wise Copy Count — read-only mirror of portal /Admin/ExamDateWise. */
@Component({
  selector: 'app-nodal-centre-copy-count',
  imports: [RouterLink, FormsModule, DecimalPipe],
  templateUrl: './nodal-centre-copy-count.component.html',
  styleUrl: './nodal-centre-copy-count.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class NodalCentreCopyCountComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);

  protected readonly dates = signal<string[]>([]);
  protected readonly examDate = signal('');
  protected readonly nodalFilter = signal('');
  protected readonly searchQuery = signal('');
  protected readonly nodalCentres = signal<NodalCentre[]>([]);
  protected readonly summary = signal<ReportSummary>(EMPTY_SUMMARY);
  protected readonly expanded = signal<Set<string>>(new Set());
  protected readonly loadingMeta = signal(true);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly searched = signal(false);
  protected readonly page = signal(1);
  /** 0 = All rows on one page. */
  protected readonly pageSize = signal(25);
  protected readonly pageSizeOptions: Array<number | 'all'> = [10, 25, 50, 'all'];

  protected readonly visible = computed(() => {
    const code = this.nodalFilter();
    const q = this.searchQuery().trim().toLowerCase();
    // Hide "Not mapped in NodalCenterList" — only show mapped nodal centres.
    return this.nodalCentres().filter(
      (n) =>
        n.mapped &&
        (!code || n.nodalCentreCode === code) &&
        (!q || nodalMatches(n, q))
    );
  });

  protected readonly visibleSummary = computed<ReportSummary>(() => {
    const list = this.visible();
    const papers = new Set<string>();
    for (const n of list) for (const p of n.papers) papers.add(p.paperCode);
    return {
      nodalCentres: list.length,
      totalCopies: list.reduce((t, n) => t + n.totalCopies, 0),
      totalCentres: list.reduce((t, n) => t + n.totalCentres, 0),
      papers: papers.size
    };
  });

  protected readonly maxCopies = computed(() =>
    this.visible().reduce((m, n) => Math.max(m, n.totalCopies), 0)
  );

  protected readonly allExpanded = computed(() => {
    const list = this.visible();
    const open = this.expanded();
    return list.length > 0 && list.every((n) => open.has(n.nodalCentreCode));
  });

  protected readonly effectivePageSize = computed(() => {
    const size = this.pageSize();
    if (size === 0) return Math.max(this.visible().length, 1);
    return size;
  });

  protected readonly totalPages = computed(() => {
    const total = this.visible().length;
    const size = this.effectivePageSize();
    return total === 0 ? 1 : Math.ceil(total / size);
  });

  protected readonly pagedRows = computed(() => {
    const size = this.effectivePageSize();
    const current = Math.min(this.page(), this.totalPages());
    const start = (current - 1) * size;
    return this.visible().slice(start, start + size);
  });

  protected readonly pageStart = computed(() => {
    if (!this.visible().length) return 0;
    return (Math.min(this.page(), this.totalPages()) - 1) * this.effectivePageSize() + 1;
  });

  protected readonly pageEnd = computed(() => {
    if (!this.visible().length) return 0;
    return Math.min(this.pageStart() + this.effectivePageSize() - 1, this.visible().length);
  });

  ngOnInit(): void {
    this.loadFilters();
  }

  protected onExamDateChange(value: string): void {
    if (!value || value === this.examDate()) return;
    this.examDate.set(value);
    this.page.set(1);
    this.loadReport();
  }

  protected onNodalChange(value: string): void {
    this.nodalFilter.set(value);
    this.page.set(1);
    this.expandAllVisible();
  }

  protected onSearchChange(value: string): void {
    this.searchQuery.set(value);
    this.page.set(1);
    this.expandAllVisible();
  }

  protected onPageSizeChange(value: number | 'all' | string): void {
    if (value === 'all' || value === 'All') this.pageSize.set(0);
    else this.pageSize.set(Number(value) || 25);
    this.page.set(1);
    this.expandAllVisible();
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

  protected isOpen(n: NodalCentre): boolean {
    return this.expanded().has(n.nodalCentreCode);
  }

  protected toggle(n: NodalCentre): void {
    const next = new Set(this.expanded());
    if (next.has(n.nodalCentreCode)) next.delete(n.nodalCentreCode);
    else next.add(n.nodalCentreCode);
    this.expanded.set(next);
  }

  protected toggleAll(): void {
    if (this.allExpanded()) {
      this.expanded.set(new Set());
      return;
    }
    this.expandAllVisible();
  }

  /** Default: all filtered nodal centres stay expanded. */
  private expandAllVisible(): void {
    this.expanded.set(new Set(this.visible().map((n) => n.nodalCentreCode)));
  }

  protected barWidth(n: NodalCentre): number {
    const max = this.maxCopies();
    return max ? Math.max(n.totalCopies ? 4 : 0, Math.round((n.totalCopies / max) * 100)) : 0;
  }

  protected paperPreview(n: NodalCentre, limit = 3): Paper[] {
    return this.sortedPapers(n).slice(0, limit);
  }

  /** Highest copy count first — easier to scan. */
  protected sortedPapers(n: NodalCentre): Paper[] {
    return [...n.papers].sort((a, b) => (b.copies || 0) - (a.copies || 0));
  }

  protected displayDate(iso: string): string {
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '—';
    const [y, m, d] = iso.split('-');
    return `${d}-${m}-${y}`;
  }

  protected longDate(iso: string): string {
    if (!iso) return '';
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-GB', {
      weekday: 'long',
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  }

  /** Portal/PDF format in one cell: CODE - SUBJECT (copies) */
  protected paperAnnexureLine(p: Paper): string {
    const subject = p.subject || p.paperName || '';
    return `${p.paperCode} - ${subject} (${p.copies})`;
  }

  /** All papers in one horizontal line for a centre row. */
  protected papersOneLine(papers: Paper[]): string {
    if (!papers?.length) return '';
    return papers.map((p) => this.paperAnnexureLine(p)).join('  |  ');
  }

  /** Full expanded report → browser print dialog (Save as PDF). */
  protected downloadPdf(): void {
    const list = this.visible();
    if (!list.length) {
      this.error.set('No rows to download.');
      return;
    }
    this.error.set('');
    printHtml(
      buildReportPdfHtml({
        examDate: this.examDate(),
        displayDate: this.displayDate(this.examDate()),
        longDate: this.longDate(this.examDate()),
        summary: this.visibleSummary(),
        nodalCentres: list
      })
    );
  }

  /** Portal Print Annexure — one printable page per nodal centre. */
  protected printAnnexure(): void {
    const list = this.visible();
    if (!list.length) {
      this.error.set('No rows to print.');
      return;
    }
    this.error.set('');
    printHtml(
      buildAnnexureHtml({
        examDate: this.examDate(),
        displayDate: this.displayDate(this.examDate()),
        longDate: this.longDate(this.examDate()),
        summary: this.visibleSummary(),
        nodalCentres: list
      })
    );
  }

  protected exportExcel(): void {
    const list = this.visible();
    if (!list.length) {
      this.error.set('No rows to export.');
      return;
    }
    this.error.set('');

    const td = 'border:1px solid #000;padding:4px 6px;vertical-align:top;';
    const th = `${td}background:#1F4E79;color:#FFFFFF;font-weight:700;text-align:center;`;
    const num = `${td}text-align:right;`;
    const rows: string[] = [];
    for (const n of list) {
      for (const c of n.centres) {
        const papers = c.papers
          .map((p) => `${p.paperCode}-${p.subject ?? ''}- ${p.copies}`)
          .join('<br style="mso-data-placement:same-cell;" />');
        rows.push(`<tr>
          <td style="${td}text-align:center;">${n.sno}</td>
          <td style="${td}mso-number-format:'\\@';">${esc(n.nodalCentreCode)}</td>
          <td style="${td}">${esc(n.nodalCentre)}</td>
          <td style="${td}mso-number-format:'\\@';">${esc(c.examCenterCode)}</td>
          <td style="${td}">${esc(c.examCentre)}</td>
          <td style="${num}">${c.copies}</td>
          <td style="${td}">${papers}</td>
        </tr>`);
      }
      rows.push(`<tr>
        <td colspan="5" style="${td}text-align:right;font-weight:700;background:#EEF2F7;">Total – ${esc(n.nodalCentreCode || 'Not mapped')} (${n.totalCentres} centres)</td>
        <td style="${num}font-weight:700;background:#EEF2F7;">${n.totalCopies}</td>
        <td style="${td}background:#EEF2F7;"></td>
      </tr>`);
    }
    const s = this.visibleSummary();

    const html = `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
<head><meta charset="UTF-8" />
<!--[if gte mso 9]><xml><x:ExcelWorkbook><x:ExcelWorksheets><x:ExcelWorksheet>
<x:Name>NodalCentreCopyCount</x:Name><x:WorksheetOptions><x:DisplayGridlines/></x:WorksheetOptions>
</x:ExcelWorksheet></x:ExcelWorksheets></x:ExcelWorkbook></xml><![endif]-->
<style>table { border-collapse: collapse; font-family: Calibri, Arial, sans-serif; font-size: 11pt; }</style>
</head><body><table>
  <tr><td colspan="7" style="font-weight:700;font-size:14pt;">Nodal Centre Wise Copy Count – Exam Date ${esc(this.displayDate(this.examDate()))}</td></tr>
  <tr>
    <th style="${th}">S.No.</th><th style="${th}">Nodal Centre Code</th><th style="${th}">Nodal Centre</th>
    <th style="${th}">Exam Centre Code</th><th style="${th}">Exam Centre</th><th style="${th}">Copy Count</th>
    <th style="${th}">Papers (PaperID-Subject- Copies)</th>
  </tr>
  ${rows.join('\n')}
  <tr>
    <td colspan="5" style="${td}text-align:right;font-weight:700;background:#D6EAF8;">Grand Total (${s.totalCentres} centres, ${s.papers} papers)</td>
    <td style="${num}font-weight:700;background:#D6EAF8;">${s.totalCopies}</td>
    <td style="${td}background:#D6EAF8;"></td>
  </tr>
</table></body></html>`;

    const blob = new Blob(['\ufeff' + html], { type: 'application/vnd.ms-excel;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `NodalCentreCopyCount_${this.examDate() || 'report'}.xls`;
    a.click();
    URL.revokeObjectURL(url);
  }

  private loadFilters(): void {
    this.loadingMeta.set(true);
    this.http
      .get<FiltersResponse>(`${environment.apiUrl}/dashboard/nodal-centre-copy-count/filters`)
      .subscribe({
        next: (res) => {
          const asc = upcomingExamDates(res.dates ?? []);
          this.dates.set(asc);
          const fromQuery = String(this.route.snapshot.queryParamMap.get('examDate') || '').trim();
          this.examDate.set(fromQuery && asc.includes(fromQuery) ? fromQuery : defaultExamDate(asc));
          this.loadingMeta.set(false);
          if (this.examDate()) this.loadReport();
        },
        error: () => {
          this.loadingMeta.set(false);
          this.error.set('Could not load exam dates. Is the API running?');
        }
      });
  }

  private loadReport(): void {
    const examDate = this.examDate();
    if (!examDate) return;
    this.loading.set(true);
    this.error.set('');
    this.page.set(1);
    const params = new HttpParams().set('examDate', examDate);
    this.http
      .get<ReportResponse>(`${environment.apiUrl}/dashboard/nodal-centre-copy-count`, { params })
      .subscribe({
        next: (res) => {
          if (res.examDate !== this.examDate()) return;
          const list = res.nodalCentres ?? [];
          this.nodalCentres.set(list);
          this.summary.set(res.summary ?? EMPTY_SUMMARY);
          if (this.nodalFilter() && !list.some((n) => n.nodalCentreCode === this.nodalFilter())) {
            this.nodalFilter.set('');
          }
          this.searched.set(true);
          this.loading.set(false);
          this.expandAllVisible();
        },
        error: (err) => {
          this.nodalCentres.set([]);
          this.summary.set(EMPTY_SUMMARY);
          this.expanded.set(new Set());
          this.searched.set(true);
          this.loading.set(false);
          this.error.set(err?.error?.message || 'Could not load Nodal Centre Wise Copy Count.');
        }
      });
  }
}

function nodalMatches(n: NodalCentre, q: string): boolean {
  const hay = [
    n.nodalCentreCode,
    n.nodalCentre,
    ...n.centres.map((c) => `${c.examCenterCode} ${c.examCentre ?? ''}`),
    ...n.papers.map((p) => `${p.paperCode} ${p.subject ?? ''} ${p.paperName ?? ''}`)
  ]
    .join(' ')
    .toLowerCase();
  return hay.includes(q);
}

function esc(value: string | number | null | undefined): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
