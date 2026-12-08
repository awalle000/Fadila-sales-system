import { useState, useEffect } from 'react';
import './InstallPWA.css';

const isStandaloneMode = () =>
  typeof window !== 'undefined' &&
  window.matchMedia('(display-mode: standalone)').matches;

const isRecentlyDismissed = () => {
  const dismissedUntil = localStorage.getItem('pwa-install-dismissed-until');
  return Boolean(dismissedUntil && Date.now() < parseInt(dismissedUntil, 10));
};

const InstallPWA = () => {
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [showInstallPrompt, setShowInstallPrompt] = useState(false);
  const [isInstalled, setIsInstalled] = useState(isStandaloneMode);
  const [isDismissed, setIsDismissed] = useState(isRecentlyDismissed);

  useEffect(() => {
    if (isInstalled) {
      return;
    }

    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
    if (isIOS) {
      return;
    }

    let promptTimer = null;

    const handleBeforeInstallPrompt = (e) => {
      e.preventDefault();
      setDeferredPrompt(e);
      promptTimer = setTimeout(() => {
        setShowInstallPrompt(true);
      }, 3000);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setShowInstallPrompt(false);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      if (promptTimer) clearTimeout(promptTimer);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, [isInstalled]);

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;

    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;

    if (outcome === 'accepted') {
      setShowInstallPrompt(false);
    }

    setDeferredPrompt(null);
  };

  const handleDismiss = () => {
    setShowInstallPrompt(false);
    setIsDismissed(true);
    const dismissedUntil = Date.now() + 24 * 60 * 60 * 1000;
    localStorage.setItem('pwa-install-dismissed-until', String(dismissedUntil));
  };

  if (isInstalled || !showInstallPrompt || isDismissed) {
    return null;
  }

  return (
    <div className="install-pwa-banner">
      <div className="install-pwa-content">
        <div className="install-pwa-icon">📱</div>
        <div className="install-pwa-text">
          <h3>Install Fadila Sales App</h3>
          <p>Install the app on your device for quick access</p>
        </div>
        <div className="install-pwa-actions">
          <button className="install-btn" onClick={handleInstallClick}>
            Install
          </button>
          <button className="dismiss-btn" onClick={handleDismiss}>
            Not Now
          </button>
        </div>
      </div>
    </div>
  );
};

export default InstallPWA;
