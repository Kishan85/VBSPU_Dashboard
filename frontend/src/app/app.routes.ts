import { Routes } from '@angular/router';
import { authGuard, guestGuard } from './auth/auth.guard';
import { LoginComponent } from './auth/login/login.component';
import { DashboardComponent } from './dashboard/dashboard.component';
import { ExamStatusComponent } from './dashboard/pages/exam-status/exam-status.component';
import { ExamSupervisionComponent } from './dashboard/pages/exam-supervision/exam-supervision.component';
import { ExamEvaluatorsComponent } from './dashboard/pages/exam-evaluators/exam-evaluators.component';
import { ExamScheduleComponent } from './dashboard/pages/exam-schedule/exam-schedule.component';
import { ExamAttendanceComponent } from './dashboard/pages/exam-attendance/exam-attendance.component';
import { ExamRemunerationComponent } from './dashboard/pages/exam-remuneration/exam-remuneration.component';
import { ExaminerSubjectCopyComponent } from './dashboard/pages/examiner-subject-copy/examiner-subject-copy.component';
import { CopyScanStatusComponent } from './dashboard/pages/copy-scan-status/copy-scan-status.component';
import { AttendanceVerificationSummaryComponent } from './dashboard/pages/attendance-verification-summary/attendance-verification-summary.component';
import { TopCentreMeetingWiseComponent } from './dashboard/pages/top-centre-meeting-wise/top-centre-meeting-wise.component';
import { RemunerationSummaryComponent } from './dashboard/pages/remuneration-summary/remuneration-summary.component';
import { NodalCentreCopyCountComponent } from './dashboard/pages/nodal-centre-copy-count/nodal-centre-copy-count.component';
import { SectionComponent } from './dashboard/pages/section/section.component';

export const routes: Routes = [
  { path: 'login', component: LoginComponent, canActivate: [guestGuard], title: 'Sign in – VBSPU Dashboard' },
  {
    path: '',
    component: DashboardComponent,
    canActivate: [authGuard],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'vc-drilldown' },
      {
        path: 'vc-drilldown',
        loadComponent: () =>
          import('./dashboard/pages/vc-drilldown/vc-drilldown.component').then((m) => m.VcDrilldownComponent),
        title: 'Dashboard – VBSPU Dashboard'
      },
      { path: 'exam-status', component: ExamStatusComponent, title: 'Exam Status – VBSPU Dashboard' },
      {
        path: 'exam-supervision',
        component: ExamSupervisionComponent,
        title: 'Exam Supervision – VBSPU Dashboard'
      },
      {
        path: 'exam-evaluators',
        component: ExamEvaluatorsComponent,
        title: 'Exam Evaluator List – VBSPU Dashboard'
      },
      {
        path: 'exam-schedule',
        component: ExamScheduleComponent,
        title: 'Exam Schedule – VBSPU Dashboard'
      },
      {
        path: 'exam-attendance',
        component: ExamAttendanceComponent,
        title: 'Exam Attendance – VBSPU Dashboard'
      },
      {
        path: 'exam-remuneration',
        component: ExamRemunerationComponent,
        title: 'Examiner Remuneration Report – VBSPU Dashboard'
      },
      {
        path: 'examiner-subject-copy',
        component: ExaminerSubjectCopyComponent,
        title: 'Examiner Subject wise Copy Count – VBSPU Dashboard'
      },
      {
        path: 'copy-scan-status',
        component: CopyScanStatusComponent,
        title: 'Copy Scan Status – VBSPU Dashboard'
      },
      {
        path: 'attendance-verification-summary',
        component: AttendanceVerificationSummaryComponent,
        title: 'Attendance Verification Summary – VBSPU Dashboard'
      },
      {
        path: 'top-centre-meeting-wise',
        component: TopCentreMeetingWiseComponent,
        title: 'Major Examination Centres – VBSPU Dashboard'
      },
      {
        path: 'remuneration-summary',
        component: RemunerationSummaryComponent,
        title: 'Remuneration Summary – VBSPU Dashboard'
      },
      {
        path: 'nodal-centre-copy-count',
        component: NodalCentreCopyCountComponent,
        title: 'Nodal Centre Wise Copy Count – VBSPU Dashboard'
      },
      { path: ':section', component: SectionComponent, title: 'VBSPU VC Dashboard' }
    ]
  },
  { path: '**', redirectTo: 'vc-drilldown' }
];
