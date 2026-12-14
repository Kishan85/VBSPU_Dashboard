const { getPool3, sql } = require('../config/db');
const {
  exactSubject,
  subjectMatches,
  loadPortalSubjectNatureFilters,
  loadEvaluatorSubjectMap,
} = require('./remuneration-filters');
const {
  emptyExpenditure,
  buildExpenditureOverview,
} = require('./remuneration-expenditure.service');
const examRemunerationService = require('./exam-remuneration.service');

/**
 * Remuneration Summary (PU_2027).
 * Summary view = same examiner bill rows as Examiner Remuneration Report
 * (Pending / Sent to COE / Sent to Account / Approved / All).
 * Bank Payment List still uses Proc_ExaminerPaymentList.
 * Approval / TWF use approval SP.
 */

/** Map exam-remuneration report row → summary table row. */
const mapBillRowToSummary = (r) => ({
  evlCode: r.evlCode ?? null,
  examinerName: r.examinerName ?? null,
  subject: r.subject ?? null,
  college: r.examinerCollege ?? null,
  natureOfAppointment: r.natureOfAppointment ?? null,
  bankAccNo: r.bankAccNo ?? null,
  ifsc: r.ifsc ?? null,
  voucherNo: r.voucherNo ?? null,
  status: r.status ?? null,
  remark: r.remark ?? null,
  da: num(r.da),
  ta: num(r.ta),
  paperSetter: num(r.paperSetter),
  remunerationUg: num(r.remunerationUg),
  remunerationPg: num(r.remunerationPg),
  remunerationTotal: num(r.remunerationTotal),
  totalCopiesUg: num(r.totalCopiesUg),
  totalCopiesPg: num(r.totalCopiesPg),
  grossAmount: num(r.grossAmount),
  tds: num(r.tds),
  twf: num(r.twf),
  netAmount: num(r.netAmount),
  approvedOn: null,
  approvedOnDisplay: null,
});


const clean = (value) => {
  if (value == null) return null;
  const s = String(value).replace(/^[`'\s]+|[`'\s]+$/g, '').trim();
  return s || null;
};

const num = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

const formatDate = (value) => {
  if (!value) return null;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  const ist = new Date(d.getTime() + 330 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
};

const displayDate = (value) => {
  const iso = formatDate(value);
  if (!iso) return null;
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
};

const getFilters = async () => {
  const pool = await getPool3();
  const { subjects, natures } = await loadPortalSubjectNatureFilters(pool, { cleanNature: clean });
  return {
    subjects,
    natures,
    database: 'PU_2027',
  };
};

const loadReportMap = async (pool, { examinerCode, subject, nature }) => {
  const result = await pool
    .request()
    .input('ExaminerCode', sql.VarChar(20), examinerCode || null)
    .input('SubjectId', sql.VarChar(600), subject || null)
    .input('NatureCollege', sql.VarChar(300), nature || null)
    .execute('dbo.GetExaminerRenumerationReport');

  const map = new Map();
  for (const r of result.recordset || []) {
    const code = clean(r.EVL_Code);
    if (!code) continue;
    const remUg = num(r.RenumerationUG);
    const remPg = num(r.RenumerationPG);
    const da = num(r.DA);
    const ta = num(r.TravelingAllowance);
    const paperSetter = num(r.PaperSetter);
    map.set(code.toUpperCase(), {
      evlCode: code,
      examinerName: clean(r.tname),
      examinerCollege: clean(r.ExaminerCollege),
      natureOfAppointment: clean(r.NatureCollege),
      subject: exactSubject(r.Subject),
      bankAccNo: clean(r.BankAcno)?.replace(/^[`']+/, '') || null,
      ifsc: clean(r.IFSC),
      totalCopiesUg: num(r.TotalCopiesUG),
      totalCopiesPg: num(r.TotalCopiesPG),
      returnCopies: num(r.ReturnCopies),
      remunerationUg: remUg,
      remunerationPg: remPg,
      da,
      ta,
      paperSetter,
      computedGross: remUg + remPg + da + ta + paperSetter,
    });
  }
  return map;
};

const loadApprovalRows = async (pool) => {
  const result = await pool.request().execute('dbo.Proc_GetExaminerRemunerationApproval');
  return (result.recordset || []).map((r) => ({
    evaluatorCode: clean(r.EvaluatorCode),
    status: clean(r.Status),
    remark: clean(r.Remark),
    voucherNo: clean(r.VoucherNo),
    da: num(r.DA),
    ta: num(r.TA),
    grossAmount: num(r.GrossAmount),
    tds: num(r.TDS),
    twf: num(r.TWF),
    netAmount: num(r.NetAmount),
    twfWaived: Boolean(r.TWFWaived),
    twfApplied: Boolean(r.TWFApplied),
    tdsWaived: Boolean(r.TDSWaived),
    tdsApplied: Boolean(r.TDSApplied),
    approvedOn: formatDate(r.ApprovedOn),
    approvedOnDisplay: displayDate(r.ApprovedOn),
  }));
};

const loadPaymentList = async (pool, { fromDate, toDate, evaluatorCode }) => {
  const result = await pool
    .request()
    .input('FromDate', sql.Date, fromDate || null)
    .input('ToDate', sql.Date, toDate || null)
    .input('EvaluatorCode', sql.VarChar(50), evaluatorCode || null)
    .execute('dbo.Proc_ExaminerPaymentList');

  return (result.recordset || []).map((r) => ({
    evlCode: clean(r.EvaluatorCode),
    examinerName: clean(r.ExaminerName),
    subject: exactSubject(r.Subject),
    college: clean(r.College),
    panNo: clean(r.PanNo),
    bankName: clean(r.BankName),
    bankBranch: clean(r.BankBranch),
    bankAccNo: clean(r.BankAcNo),
    ifsc: clean(r.IFSC),
    voucherNo: clean(r.VoucherNo),
    grossAmount: num(r.GrossAmount),
    tds: num(r.IT),
    twf: num(r.TWF),
    da: num(r.DA),
    ta: num(r.TA),
    netAmount: num(r.NetAmount),
    approvedOn: formatDate(r.EntryDate),
    approvedOnDisplay: displayDate(r.EntryDate),
    createdBy: clean(r.CreatedBy),
    status: 'A',
  }));
};

const matchesText = (row, subject, nature) => {
  if (subject && !subjectMatches(row.subject, subject)) return false;
  if (nature) {
    const rowNature = String(row.natureOfAppointment || row.nature || '').toLowerCase();
    if (rowNature !== nature.toLowerCase()) return false;
  }
  return true;
};

const buildSummary = (rows) => ({
  approvedExaminers: rows.length,
  grossAmount: rows.reduce((n, r) => n + num(r.grossAmount), 0),
  tds: rows.reduce((n, r) => n + num(r.tds), 0),
  netAmount: rows.reduce((n, r) => n + num(r.netAmount), 0),
});

/**
 * @param {'summary'|'approval'|'twf-it'|'bank-payment'} view
 */
const getReport = async (filters = {}) => {
  const view = String(filters.view || 'summary').toLowerCase();
  // Portal posts exact #SubjectId option value (do not trim — leading spaces are significant).
  const subject =
    filters.subject == null || filters.subject === '' ? null : String(filters.subject);
  const nature = clean(filters.nature);
  const examinerCode = clean(filters.examinerCode || filters.evlCode);
  const fromDate = formatDate(filters.approvedFrom || filters.fromDate);
  const toDate = formatDate(filters.approvedTo || filters.toDate);

  const pool = await getPool3();

  // Summary = Examiner Remuneration Report bill rows (same Pending/COE/Account/Approved/All).
  if (view === 'summary') {
    const statusFilter = String(filters.status || 'ALL').trim().toUpperCase() || 'ALL';
    const billReport = await examRemunerationService.getReport({
      year: '2027',
      examinerCode,
      subject: subject || '',
      nature: nature || '',
      status: 'ALL',
    });
    // Always return ALL bill rows; UI filters by Pending/COE/Account/Approved tabs
    // (same counts + amounts as Examiner Remuneration Report).
    const allBillRows = (billReport.rows || []).map(mapBillRowToSummary);
    const approvedRows = allBillRows.filter((r) => String(r.status || '').toUpperCase() === 'A');
    const summary = buildSummary(approvedRows);
    const expenditure = await buildExpenditureOverview({
      year: '2027',
      paidRows: approvedRows,
    });
    return {
      view: 'summary',
      filters: {
        subject,
        nature,
        examinerCode,
        approvedFrom: fromDate,
        approvedTo: toDate,
        status: statusFilter === 'ALL' ? 'ALL' : statusFilter,
      },
      summary,
      counts: billReport.counts || { P: 0, C: 0, S: 0, A: 0, ALL: allBillRows.length },
      rows: allBillRows,
      expenditure,
      emptyMessage: 'No examiner remuneration records found.',
    };
  }

  if (view === 'bank-payment') {
    let rows = await loadPaymentList(pool, { fromDate, toDate, evaluatorCode: examinerCode });

    // Payment list lacks Nature / Remuneration Total — enrich from GetExaminerRenumerationReport.
    const reportMap = await loadReportMap(pool, { examinerCode, subject: null, nature: null });
    const subjectMap = await loadEvaluatorSubjectMap(
      pool,
      rows.map((r) => r.evlCode)
    );
    rows = rows.map((r) => {
      const code = String(r.evlCode || '').toUpperCase();
      const extra = reportMap.get(code);
      const remUg = extra?.remunerationUg || 0;
      const remPg = extra?.remunerationPg || 0;
      const remTotal = remUg + remPg || Math.max(0, num(r.grossAmount) - num(r.da) - num(r.ta) + num(r.twf));
      return {
        ...r,
        subject: subjectMap.get(code) || extra?.subject || r.subject || null,
        natureOfAppointment: extra?.natureOfAppointment || r.natureOfAppointment || null,
        bankAccNo: r.bankAccNo || extra?.bankAccNo || null,
        ifsc: r.ifsc || extra?.ifsc || null,
        remunerationUg: remUg,
        remunerationPg: remPg,
        remunerationTotal: remTotal,
        paperSetter: extra?.paperSetter || 0,
        totalCopiesUg: extra?.totalCopiesUg || 0,
        totalCopiesPg: extra?.totalCopiesPg || 0,
      };
    });

    if (subject) {
      rows = rows.filter((r) => subjectMatches(r.subject, subject));
    }

    if (nature) {
      rows = rows.filter((r) => matchesText(r, null, nature));
    }

    return {
      view: 'bank-payment',
      filters: { subject, nature, examinerCode, approvedFrom: fromDate, approvedTo: toDate },
      summary: buildSummary(rows),
      rows,
      expenditure: emptyExpenditure(),
      emptyMessage: 'No approved record found.',
    };
  }

  // Approval list / TWF & IT — pending + approved/declined with amounts
  const [reportMap, approvals] = await Promise.all([
    loadReportMap(pool, { examinerCode, subject, nature }),
    loadApprovalRows(pool),
  ]);

  const subjectMap = await loadEvaluatorSubjectMap(
    pool,
    approvals.map((a) => a.evaluatorCode)
  );

  let rows = [];
  for (const a of approvals) {
    if (!a.evaluatorCode) continue;
    if (view === 'approval' && !['S', 'A', 'D', 'C'].includes(a.status)) continue;
    if (view === 'twf-it' && !['S', 'A'].includes(a.status)) continue;

    if (fromDate || toDate) {
      // For pending (no ApprovedOn), use no date filter unless approved.
      if (a.status === 'A') {
        if (fromDate && (!a.approvedOn || a.approvedOn < fromDate)) continue;
        if (toDate && (!a.approvedOn || a.approvedOn > toDate)) continue;
      } else if (view === 'summary') {
        continue;
      }
    }

    const codeKey = a.evaluatorCode.toUpperCase();
    const rep = reportMap.get(codeKey);
    if ((subject || nature || examinerCode) && !rep) {
      // SP already filtered; skip approvals without matching report row
      if (subject || nature) continue;
      if (examinerCode && a.evaluatorCode.toUpperCase() !== examinerCode.toUpperCase()) continue;
    }
    if (rep && !matchesText(rep, subject, nature)) continue;
    if (examinerCode && a.evaluatorCode.toUpperCase() !== examinerCode.toUpperCase()) continue;

    const gross = a.grossAmount || rep?.computedGross || 0;
    const tds = a.tds || 0;
    const twf = a.twf || 0;
    const net = a.netAmount || gross - tds;
    const remUg = rep?.remunerationUg || 0;
    const remPg = rep?.remunerationPg || 0;
    rows.push({
      evlCode: a.evaluatorCode,
      examinerName: rep?.examinerName || null,
      subject: subjectMap.get(codeKey) || exactSubject(rep?.subject) || null,
      college: rep?.examinerCollege || null,
      natureOfAppointment: rep?.natureOfAppointment || null,
      bankAccNo: rep?.bankAccNo || null,
      ifsc: rep?.ifsc || null,
      voucherNo: a.voucherNo,
      status: a.status,
      remark: a.remark,
      da: a.da || rep?.da || 0,
      ta: a.ta || rep?.ta || 0,
      paperSetter: rep?.paperSetter || 0,
      remunerationUg: remUg,
      remunerationPg: remPg,
      remunerationTotal: remUg + remPg,
      totalCopiesUg: rep?.totalCopiesUg || 0,
      totalCopiesPg: rep?.totalCopiesPg || 0,
      grossAmount: gross,
      tds,
      twf,
      netAmount: net,
      twfWaived: a.twfWaived,
      twfApplied: a.twfApplied,
      tdsWaived: a.tdsWaived,
      tdsApplied: a.tdsApplied,
      approvedOn: a.approvedOn,
      approvedOnDisplay: a.approvedOnDisplay,
    });
  }

  rows.sort((a, b) => String(a.examinerName || '').localeCompare(String(b.examinerName || ''))
    || String(a.evlCode || '').localeCompare(String(b.evlCode || '')));

  const summaryRows = view === 'twf-it' ? rows.filter((r) => r.status === 'A' || r.status === 'S') : rows;
  const summary = buildSummary(
    view === 'approval' ? rows.filter((r) => r.status === 'A') : summaryRows.filter((r) => r.status === 'A')
  );

  // Approval view: paid totals from completed payment list (not pending bills).
  let expenditure = emptyExpenditure();
  if (view === 'approval') {
    const paidRows = await loadPaymentList(pool, { fromDate, toDate, evaluatorCode: examinerCode });
    const paidEnriched = paidRows.map((r) => {
      const extra = reportMap.get(String(r.evlCode || '').toUpperCase());
      return {
        ...r,
        remunerationUg: extra?.remunerationUg || 0,
        remunerationPg: extra?.remunerationPg || 0,
      };
    });
    expenditure = await buildExpenditureOverview({ year: '2027', paidRows: paidEnriched });
  }

  return {
    view,
    filters: { subject, nature, examinerCode, approvedFrom: fromDate, approvedTo: toDate },
    summary,
    rows,
    expenditure,
    emptyMessage:
      view === 'approval'
        ? 'No approval records found.'
        : view === 'twf-it'
          ? 'No TWF / IT records found.'
          : 'No approved record found.',
  };
};

module.exports = { getFilters, getReport };
