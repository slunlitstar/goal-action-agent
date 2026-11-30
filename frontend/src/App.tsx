import { createBrowserRouter, Outlet } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { AppProvider } from './store/AppContext';
import { UnlockPage } from './pages/UnlockPage';
import { HomePage } from './pages/HomePage';
import { GoalsPage } from './pages/GoalsPage';
import { GoalNewPage } from './pages/GoalNewPage';
import { GoalDetailPage } from './pages/GoalDetailPage';
import { ChatPage } from './pages/ChatPage';
import { SettingsPage } from './pages/SettingsPage';
import { ExperiencePage } from './pages/ExperiencePage';
import { PlanPage } from './pages/PlanPage';
import { NotFoundPage } from './pages/NotFoundPage';

/** 根布局:把会话/版本号上下文挂在 router 内部,useNavigate 才可用。 */
function RootLayout() {
  return (
    <AppProvider>
      <Outlet />
    </AppProvider>
  );
}

export const router = createBrowserRouter([
  {
    element: <RootLayout />,
    children: [
      { path: 'unlock', element: <UnlockPage /> },
      {
        element: <AppShell />,
        children: [
          { index: true, element: <HomePage /> },
          { path: 'goals', element: <GoalsPage /> },
          { path: 'goals/new', element: <GoalNewPage /> },
          { path: 'goals/:id', element: <GoalDetailPage /> },
          { path: 'goals/:id/plan', element: <PlanPage /> },
          { path: 'chat', element: <ChatPage /> },
          { path: 'experiences', element: <ExperiencePage /> },
          { path: 'settings', element: <SettingsPage /> },
        ],
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);
