const { getPool2ForDatabase, getPool3, sql } = require('../config/db');
const {
  exactSubject,
  subjectMatches,
  loadPortalSubjectNatureFilters,
  loadEvaluatorSubjectMap,
} = require('./remuneration-filters');

/**
 * Examiner Remuneration Report — portal mirror (read-only SELECT).
 * Source: http://103.163.166.62/Admin/ExaminerRenumerationReport?Status=P
 * Data: PU_2027 GetExaminerRenumerationReport (examiner details) + Lot_Allotment bills
 *       + tbl_ExaminerRemunerationApproval + tbl_LotAllotAllowance TA / Local Allowance.
 * No inserts/updates — dashboard only selects and displays.
 */

const clean = (value) => {
  if (value == null) return null;
  const s = String(value).replace(/^[`'\s]+|[`'\s]+$/g, '').trim();
  return s || null;
};

const num = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

const round2 = (value) => Math.round((num(value) + Number.EPSILON) * 100) / 100;

const isInternal = (nature) => /INTERNAL/i.test(String(nature || ''));
const isAidedOrGov = (nature) => /AIDED|GOVERNMENT/i.test(String(nature || ''));
const normalizeStatus = (approvalStatus) => {
  if (!approvalStatus) return 'P';
  const s = String(approvalStatus).trim().toUpperCase();
  if (s === 'D') return 'P'; // declined → treat as pending again (portal)
  if (['P', 'C', 'S', 'A'].includes(s)) return s;
  return 'P';
};

const YEARS = ['2026', '2027'];
const CURRENT_YEAR = '2027';

const resolveYear = (raw) => {
  const y = String(raw || '').trim();
  return YEARS.includes(y) ? y : CURRENT_YEAR;
};

/**
 * Session database for the year: 2027 → PU_2027 (DB3), 2026 → PU_2026.
 * Returns null pool when that database has no remuneration procedures (PU_2026 today).
 */
const poolForYear = async (year) => {
  const y = resolveYear(year);
  const database = `PU_${y}`;
  const pool = y === CURRENT_YEAR ? await getPool3() : await getPool2ForDatabase(database);
  const check = await pool.request().query(`
    SELECT CASE WHEN OBJECT_ID('dbo.GetExaminerRenumerationReport') IS NOT NULL
                 AND OBJECT_ID('dbo.Proc_GetExaminerRemunerationApproval') IS NOT NULL THEN 1 ELSE 0 END AS ok`);
  const available = Number(check.recordset?.[0]?.ok) === 1;
  return { year: y, database, pool: available ? pool : null, available };
};

const getFilters = async ({ year } = {}) => {
  const { year: y, database, pool, available } = await poolForYear(year);
  if (!pool) {
    return { subjects: [], natures: [], year: y, database, available, defaultStatus: 'P' };
  }
  const { subjects, natures } = await loadPortalSubjectNatureFilters(pool, { cleanNature: clean });
  return {
    subjects,
    natures,
    year: y,
    database,
    available,
    defaultStatus: 'P',
  };
};

const executeReportSp = async (pool, { examinerCode, subject, nature }) => {
  const result = await pool
    .request()
    .input('ExaminerCode', sql.VarChar(20), examinerCode || null)
    .input('SubjectId', sql.VarChar(600), subject || null)
    .input('NatureCollege', sql.VarChar(300), nature || null)
    .execute('dbo.GetExaminerRenumerationReport');
  return result.recordset || [];
};

/**
 * Every allotted lot of the examiners in scope, with net copies (lot copies − returned scripts),
 * UG/PG level and the bill it belongs to.
 */
const loadLots = async (pool, examinerCode) => {
  const req = pool.request();
  let where = "ISNULL(LTRIM(RTRIM(LA.ExaminerCode)), '') <> ''";
  if (examinerCode) {
    req.input('ExaminerCode', sql.VarChar(50), examinerCode);
    where += ' AND LTRIM(RTRIM(LA.ExaminerCode)) = @ExaminerCode';
  }
  const result = await req.query(`
    ;WITH R AS (
      SELECT LOT_NO, COUNT(*) AS n FROM dbo.Student_marks WITH (NOLOCK) WHERE IsReturn = 1 GROUP BY LOT_NO
    )
    SELECT UPPER(LTRIM(RTRIM(LA.ExaminerCode))) AS code,
           LTRIM(RTRIM(LA.Lot_No)) AS lotNo,
           CONVERT(char(10), LA.AllotDate, 23) AS allotDay,
           ISNULL(LA.NoOfCopies, 0) AS allotCopies,
           CAST(ISNULL(LA.isReceived, 0) AS int) AS received,
           CAST(ISNULL(LA.IsBill, 0) AS int) AS billed,
           LA.BillId AS billId,
           ISNULL(L.copies, 0) - ISNULL(R.n, 0) AS netCopies,
           L.courseType
    FROM dbo.Lot_Allotment LA WITH (NOLOCK)
    OUTER APPLY (
      SELECT SUM(CAST(l.NO_OF_COPIES AS int)) AS copies, MAX(c.FK_Coursetype) AS courseType
      FROM dbo.lot l WITH (NOLOCK)
      INNER JOIN dbo.Course c WITH (NOLOCK) ON l.course = c.Course
      WHERE l.LOT_NO = LA.Lot_No
    ) L
    LEFT JOIN R ON R.LOT_NO = LA.Lot_No
    WHERE ${where}
  `);
  return result.recordset || [];
};

/** Saved TA / Local Allowance per lot (tbl_LotAllotAllowance), oldest first. */
const loadAllowances = async (pool) => {
  const result = await pool.request().query(`
    SELECT Id, LTRIM(RTRIM(Lot_No)) AS lotNo, UPPER(LTRIM(RTRIM(ExaminerCode))) AS code,
           LTRIM(RTRIM(ISNULL(AllowanceType, ''))) AS type, Distance AS distance
    FROM dbo.tbl_LotAllotAllowance WITH (NOLOCK)
    ORDER BY Id
  `);
  const byLot = new Map();
  const firstByExaminer = new Map();
  for (const a of result.recordset || []) {
    if (a.type !== 'TA' && a.type !== 'Local Allowance') continue;
    byLot.set(a.lotNo, a);
    if (!firstByExaminer.has(a.code)) firstByExaminer.set(a.code, a);
  }
  return { byLot, firstByExaminer };
};

/** Bills created by Send to COE (tbl_ExaminerRemunerationApproval); declined bills release their lots. */
const loadBills = async (pool, examinerCode) => {
  const req = pool.request();
  let where = "ISNULL(Status, '') <> 'D'";
  if (examinerCode) {
    req.input('ExaminerCode', sql.VarChar(50), examinerCode);
    where += ' AND LTRIM(RTRIM(EvaluatorCode)) = @ExaminerCode';
  }
  const result = await req.query(`
    SELECT Id, UPPER(LTRIM(RTRIM(EvaluatorCode))) AS code, Status, VoucherNo,
           DA, TA, GrossAmount, TDS, TWF, NetAmount,
           CopiesUG, CopiesPG, RemunerationUG, RemunerationPG, DADays
    FROM dbo.tbl_ExaminerRemunerationApproval WITH (NOLOCK)
    WHERE ${where}
    ORDER BY Id
  `);
  return result.recordset || [];
};

const stored = (value) => (value == null ? null : num(value));

/**
 * One portal row = one bill: the examiner's not-yet-billed lots (status P) or a bill sent to COE / Account.
 * Amounts follow the portal: copies × ₹20 (UG) / ₹25 (PG); TWF 5% internal; TDS 10% aided / government;
 * DA = (UG copies ÷ 125 × ₹540) + (PG copies ÷ 100 × ₹540)
 * (a DA saved in tblAllowance / bill wins); TA = first saved distance × 2 (to and fro) × ₹5.
 */
const computeBillRow = ({ raw, lots, allowances, bill }) => {
  const code = clean(raw.EVL_Code);
  const key = (code || '').toUpperCase();
  const nature = clean(raw.NatureCollege);
  const paperSetter = num(raw.PaperSetter);
  const spDa = num(raw.DA);
  const spTa = num(raw.TravelingAllowance);

  // Amounts only count lots already received back from the examiner.
  const received = lots.filter((l) => l.received);
  let copiesUg = 0;
  let copiesPg = 0;
  for (const l of received) {
    if (num(l.courseType) === 2) copiesPg += num(l.netCopies);
    else copiesUg += num(l.netCopies);
  }

  const allowance =
    received.map((l) => allowances.byLot.get(l.lotNo)).find(Boolean) ||
    (received.length ? allowances.firstByExaminer.get(key) : null) ||
    null;
  const isLocal = allowance?.type === 'Local Allowance';

  const days = new Set(received.filter((l) => num(l.allotCopies) > 30).map((l) => l.allotDay)).size;
  const daUg = round2((copiesUg / 125) * 540);
  const daPg = round2((copiesPg / 100) * 540);
  const calcDa = round2(daUg + daPg);
  const km = allowance?.type === 'TA' ? num(allowance.distance) * 2 : 0;
  const calcTa = round2(km * 5);

  let status = 'P';
  let remUg = copiesUg * 20;
  let remPg = copiesPg * 25;
  let da = spDa > 0 ? spDa : calcDa;
  let ta = calcTa > 0 ? calcTa : spTa;
  let daLabel =
    spDa <= 0 && calcDa > 0
      ? `${round2(calcDa).toFixed(2)} / UG ${copiesUg}÷125×540 + PG ${copiesPg}÷100×540`
      : null;
  let taLabel = calcTa > 0 ? `${calcTa.toFixed(2)} / ${km} km x 5` : isLocal ? 'Local Allowance' : null;
  let twf = isInternal(nature) ? round2((remUg + remPg) * 0.05) : 0;
  let tds = isAidedOrGov(nature) ? round2((remUg + remPg) * 0.1) : 0;
  let gross = null;
  let net = null;

  if (bill) {
    status = normalizeStatus(bill.Status);
    if (stored(bill.CopiesUG) != null) copiesUg = num(bill.CopiesUG);
    if (stored(bill.CopiesPG) != null) copiesPg = num(bill.CopiesPG);
    remUg = stored(bill.RemunerationUG) ?? copiesUg * 20;
    remPg = stored(bill.RemunerationPG) ?? copiesPg * 25;
    if (stored(bill.DA) != null && num(bill.DA) !== round2(da)) {
      da = num(bill.DA);
      daLabel = null;
    }
    if (stored(bill.TA) != null && num(bill.TA) !== round2(ta)) {
      ta = num(bill.TA);
      taLabel = null;
    }
    if (stored(bill.TWF) != null) twf = num(bill.TWF);
    if (stored(bill.TDS) != null) tds = num(bill.TDS);
    gross = stored(bill.GrossAmount);
    net = stored(bill.NetAmount);
  }

  const remTotal = remUg + remPg;
  const amount = round2(remTotal - twf);
  if (gross == null) gross = round2(amount + da + ta + paperSetter);
  if (net == null) net = round2(gross - tds);

  return {
    evlCode: code,
    billId: bill ? String(bill.Id) : null,
    lotCount: lots.length,
    examinerName: clean(raw.tname),
    examinerCollege: clean(raw.ExaminerCollege),
    natureOfAppointment: nature,
    subject: exactSubject(raw.Subject),
    bankAccNo: clean(raw.BankAcno)?.replace(/^[`']+/, '') || null,
    ifsc: clean(raw.IFSC),
    totalCopiesUg: copiesUg,
    totalCopiesPg: copiesPg,
    totalCopies: copiesUg + copiesPg,
    remunerationUg: remUg,
    remunerationPg: remPg,
    remunerationTotal: remTotal,
    twf,
    amount,
    da,
    daKpi: da,
    daDays: days,
    daLabel,
    ta,
    taKpi: ta,
    taKm: km,
    taLabel,
    paperSetter,
    grossAmount: gross,
    tds,
    netAmount: net,
    status,
    voucherNo: bill ? clean(bill.VoucherNo) : null,
    remark: null,
  };
};

const emptyKpis = () => ({
  examiners: 0,
  copies: 0,
  copiesUg: 0,
  copiesPg: 0,
  grossAmount: 0,
  netAmount: 0,
  tds: 0,
  twf: 0,
});

const buildKpis = (rows) => {
  const k = emptyKpis();
  for (const r of rows) {
    k.examiners += 1;
    k.copiesUg += num(r.totalCopiesUg);
    k.copiesPg += num(r.totalCopiesPg);
    k.copies += num(r.totalCopies);
    k.grossAmount = round2(k.grossAmount + num(r.grossAmount));
    k.netAmount = round2(k.netAmount + num(r.netAmount));
    k.tds = round2(k.tds + num(r.tds));
    k.twf = round2(k.twf + num(r.twf));
  }
  return k;
};

const getReport = async (filters = {}) => {
  const examinerCode = String(filters.examinerCode || filters.evlCode || '').trim();
  // Portal posts exact #SubjectId option value (do not trim — leading spaces are significant).
  const subject = filters.subject == null || filters.subject === '' ? '' : String(filters.subject);
  const nature = String(filters.nature || filters.natureOfAppointment || '').trim();
  const statusFilter = String(filters.status || 'P').trim().toUpperCase() || 'P';

  const { year, database, pool, available } = await poolForYear(filters.year);
  if (!pool) {
    return {
      totalRecord: 0,
      counts: { P: 0, C: 0, S: 0, A: 0, ALL: 0 },
      kpis: emptyKpis(),
      filters: { examinerCode, subject, nature, status: statusFilter, year, database, available },
      rows: [],
    };
  }

  // Subject filter is case/space-insensitive (unique dropdown labels) — apply in JS after SP.
  const [raw, lots, allowances, bills] = await Promise.all([
    executeReportSp(pool, { examinerCode, subject: '', nature }),
    loadLots(pool, examinerCode),
    loadAllowances(pool),
    loadBills(pool, examinerCode),
  ]);

  const rawByCode = new Map();
  for (const r of raw) {
    const key = (clean(r.EVL_Code) || '').toUpperCase();
    if (key && !rawByCode.has(key)) rawByCode.set(key, r);
  }

  const unbilled = new Map();
  const lotsByBill = new Map();
  for (const l of lots) {
    if (l.billId != null) {
      const id = String(l.billId);
      if (!lotsByBill.has(id)) lotsByBill.set(id, []);
      lotsByBill.get(id).push(l);
    } else if (!l.billed) {
      if (!unbilled.has(l.code)) unbilled.set(l.code, []);
      unbilled.get(l.code).push(l);
    }
  }

  let allRows = [];
  for (const [code, list] of unbilled) {
    const r = rawByCode.get(code);
    if (r) allRows.push(computeBillRow({ raw: r, lots: list, allowances }));
  }
  for (const b of bills) {
    const r = rawByCode.get(b.code);
    if (r) allRows.push(computeBillRow({ raw: r, lots: lotsByBill.get(String(b.Id)) || [], allowances, bill: b }));
  }

  const subjectMap = await loadEvaluatorSubjectMap(pool, [...rawByCode.keys()]);
  for (const row of allRows) {
    const key = (row.evlCode || '').toUpperCase();
    // Subject column = exact PU_Evaluators_Final.subject
    if (key && subjectMap.has(key)) row.subject = subjectMap.get(key);
  }

  if (subject) {
    allRows = allRows.filter((r) => subjectMatches(r.subject, subject));
  }

  allRows.sort(
    (a, b) =>
      String(a.evlCode || '').localeCompare(String(b.evlCode || '')) ||
      String(a.billId || '').localeCompare(String(b.billId || ''))
  );

  const counts = { P: 0, C: 0, S: 0, A: 0, ALL: allRows.length };
  for (const r of allRows) {
    if (counts[r.status] != null) counts[r.status] += 1;
  }

  const rows =
    statusFilter === 'ALL' || statusFilter === ''
      ? allRows
      : allRows.filter((r) => r.status === statusFilter);

  // KPIs follow current status + subject/nature/evl filters (fully dynamic).
  const kpis = buildKpis(rows);

  return {
    totalRecord: rows.length,
    counts,
    kpis,
    filters: {
      examinerCode,
      subject,
      nature,
      status: statusFilter === 'ALL' ? 'ALL' : statusFilter,
      year,
      database,
      available,
    },
    rows,
  };
};

/** Read-only bill view (same SPs as before; no edits). */
const getBillDetails = async (examinerCode) => {
  const code = String(examinerCode || '').trim();
  if (!code) {
    const err = new Error('Examiner code required');
    err.status = 400;
    throw err;
  }

  const pool = await getPool3();
  const [profileResult, lotsResult, report] = await Promise.all([
    pool.request().input('ExaminerCode', sql.VarChar(20), code).execute('Proc_ExaminerBillProfile'),
    pool.request().input('ExaminerCode', sql.VarChar(20), code).execute('Proc_ExaminerBillDetails'),
    getReport({ examinerCode: code, status: 'ALL' }),
  ]);

  const p = profileResult.recordset?.[0] || {};
  const reportRow = report.rows?.[0] || null;
  const lots = (lotsResult.recordset || []).map((r) => ({
    lotNo: clean(r.LotNo),
    course: clean(r.Course),
    year: clean(r.Year),
    paperCode: clean(r.PaperCode),
    paperName: clean(r.PaperName),
    level: clean(r.Level),
    totalCopies: num(r.TotalCopies),
    returnCopies: num(r.ReturnCopies),
    netCopies: num(r.NetCopies),
    rate: num(r.Rate),
    amount: num(r.Amount),
    dateAllot: clean(r.DateAllot),
    dateReceived: clean(r.DateReceived),
  }));

  const isPg = (level) => {
    const s = String(level || '').toUpperCase();
    return s === 'PG' || s.includes('POST') || s.includes('P.G');
  };
  const pgLots = lots.filter((l) => isPg(l.level));
  const ugLots = lots.filter((l) => !isPg(l.level));
  const sumLots = (list, key) => list.reduce((n, row) => n + num(row[key]), 0);

  const remunerationUg = sumLots(ugLots, 'amount') || reportRow?.remunerationUg || 0;
  const remunerationPg = sumLots(pgLots, 'amount') || reportRow?.remunerationPg || 0;
  const da = reportRow?.daKpi ?? reportRow?.da ?? 0;
  const ta = reportRow?.taKpi ?? reportRow?.ta ?? 0;
  const paperSetter = reportRow?.paperSetter ?? 0;
  const grandTotal = reportRow?.grossAmount ?? remunerationUg + remunerationPg + da + ta + paperSetter;

  return {
    billDate: new Date().toLocaleDateString('en-GB').split('/').join('-'),
    profile: {
      evaluatorCode: clean(p.EvaluatorCode) || reportRow?.evlCode || code,
      name: clean(p.Name) || reportRow?.examinerName,
      designation: clean(p.Designation),
      address: clean(p.Address),
      college: clean(p.College) || reportRow?.examinerCollege,
      subject: exactSubject(p.Subject) || reportRow?.subject,
      natureOfAppointment: reportRow?.natureOfAppointment || null,
      panNo: clean(p.PanNo),
      mobileNo: clean(p.MobileNo),
      bankName: clean(p.BankName),
      bankBranch: clean(p.BankBranch),
      bankAccNo: clean(p.BankAcNo) || reportRow?.bankAccNo,
      ifsc: clean(p.IFSC) || reportRow?.ifsc,
    },
    lots,
    ug: {
      lotCount: ugLots.length,
      rate: ugLots[0]?.rate ?? 20,
      copies: sumLots(ugLots, 'totalCopies'),
      returned: sumLots(ugLots, 'returnCopies'),
      net: sumLots(ugLots, 'netCopies'),
      amount: sumLots(ugLots, 'amount'),
      lots: ugLots,
    },
    pg: {
      lotCount: pgLots.length,
      rate: pgLots[0]?.rate ?? 25,
      copies: sumLots(pgLots, 'totalCopies'),
      returned: sumLots(pgLots, 'returnCopies'),
      net: sumLots(pgLots, 'netCopies'),
      amount: sumLots(pgLots, 'amount'),
      lots: pgLots,
    },
    summary: {
      remunerationUg,
      remunerationPg,
      da,
      ta,
      paperSetter,
      twf: reportRow?.twf || 0,
      tds: reportRow?.tds || 0,
      grossAmount: reportRow?.grossAmount || grandTotal,
      netAmount: reportRow?.netAmount || grandTotal,
      grandTotal,
    },
    totalAmount: grandTotal,
    status: reportRow?.status || 'P',
  };
};

module.exports = {
  getFilters,
  getReport,
  getBillDetails,
};
