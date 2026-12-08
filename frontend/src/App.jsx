import { BrowserRouter } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { AuthProvider } from './context/AuthContext';
import { useAuth } from './hooks/useAuth';
import AppRoutes from './routes/AppRoutes';
import Navbar from './components/layout/Navbar/Navbar';
import Sidebar from './components/layout/Sidebar/Sidebar';
import Footer from './components/layout/Footer/Footer';
import './App.css';
import InstallPWA from './components/common/InstallPWA/InstallPWA';
import OnlineStatus from './components/common/OnlineStatus/OnlineStatus';

const AppContent = () => {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div style={{
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        height: '100vh',
        fontSize: '1.5rem',
        color: '#666'
      }}>
        <div>Loading... 🧼</div>
      </div>
    );
  }

  if (!user) {
    return <AppRoutes />;
  }

  return (
    <div className="app-container">
      <Navbar />
      <div className="app-layout">
        <Sidebar />
        <main className="app-main">
          <AppRoutes />
          <Footer />
        </main>
      </div>
    </div>
  );
};

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <OnlineStatus />
        <InstallPWA />
        <AppContent />
        <Toaster
          position="top-right"
          toastOptions={{
            duration: 4000,
            style: {
              background: '#333',
              color: '#fff',
              borderRadius: '8px',
              padding: '16px'
            },
            success: {
              iconTheme: {
                primary: '#38ef7d',
                secondary: '#fff'
              }
            },
            error: {
              iconTheme: {
                primary: '#f5576c',
                secondary: '#fff'
              }
            }
          }}
        />
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
