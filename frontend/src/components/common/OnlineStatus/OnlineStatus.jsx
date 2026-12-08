import { useOnlineStatus } from '../../../hooks/useOnlineStatus';
import './OnlineStatus.css';

const OnlineStatus = () => {
  const { isOnline, wasOffline } = useOnlineStatus();

  if (isOnline && !wasOffline) {
    return null;
  }

  return (
    <div className={`online-status ${isOnline ? 'online' : 'offline'}`}>
      <div className="online-status-content">
        {isOnline ? (
          <>
            <span className="status-icon">🟢</span>
            <span>Back online</span>
          </>
        ) : (
          <>
            <span className="status-icon">🔴</span>
            <span>You are offline - Internet connection is required to record sales or invoices</span>
          </>
        )}
      </div>
    </div>
  );
};

export default OnlineStatus;
