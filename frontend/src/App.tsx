import { useEffect } from 'react';
import { Layout } from './components/Layout';
import { Sidebar } from './components/Sidebar';
import { ArticleList } from './components/ArticleList';
import { ArticleReader } from './components/ArticleReader';
import { DiscoverView } from './components/DiscoverView';
import { InterestBoardView } from './components/InterestBoardView';
import { InterestTrendsView } from './components/InterestTrendsView';
import { ToastContainer } from './components/ToastContainer';
import { ConfirmDialog } from './components/ConfirmDialog';
import { SettingsModal } from './components/SettingsModal';
import { useAppStore } from './stores/appStore';
import { useKeyboard } from './hooks/useKeyboard';

function App() {
  const {
    fetchFeeds,
    fetchArticles,
    fetchSettings,
    fetchFeedsHealth,
    setOffline,
    syncOfflineActions,
    discoverViewOpen,
    filterView,
  } = useAppStore();

  useKeyboard();

  useEffect(() => {
    fetchFeeds();
    fetchArticles(true);
    fetchSettings();
    fetchFeedsHealth();

    const handleOnline = () => {
      setOffline(false);
      syncOfflineActions();
      fetchFeeds();
      fetchArticles(true);
      fetchSettings();
      fetchFeedsHealth();
    };

    const handleOffline = () => {
      setOffline(true);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [fetchFeeds, fetchArticles, fetchSettings, fetchFeedsHealth, setOffline, syncOfflineActions]);

  return (
    <>
      <Layout
        sidebar={<Sidebar />}
        articleList={
          discoverViewOpen ? <DiscoverView /> :
          filterView === 'interests' ? <InterestBoardView /> :
          filterView === 'trends' ? <InterestTrendsView /> :
          <ArticleList />
        }
        articleReader={<ArticleReader />}
      />
      <SettingsModal />
      <ConfirmDialog />
      <ToastContainer />
    </>
  );
}

export default App;
