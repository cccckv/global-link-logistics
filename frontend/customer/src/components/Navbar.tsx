import type { User as AccountUser } from '../lib/api';
import { Link, useNavigate } from 'react-router-dom';
import { Package, LogOut, User } from 'lucide-react';
import { useEffect, useState } from 'react';

export default function Navbar() {
  const navigate = useNavigate();
  const [user, setUser] = useState<AccountUser | null>(null);

  useEffect(() => {
    const loadUser = () => {
      const userData = localStorage.getItem('user');
      if (userData) {
        setUser(JSON.parse(userData));
      } else {
        setUser(null);
      }
    };

    loadUser();

    const handleStorageChange = () => {
      loadUser();
    };

    window.addEventListener('storage', handleStorageChange);
    
    const interval = setInterval(loadUser, 1000);

    return () => {
      window.removeEventListener('storage', handleStorageChange);
      clearInterval(interval);
    };
  }, []);

  const handleLogout = () => {
    localStorage.removeItem('jwt_token');
    localStorage.removeItem('user');
    setUser(null);
    navigate('/login');
  };

  return (
    <nav className="bg-primary-dark text-white shadow-lg">
      <div className="flex items-center justify-between w-full px-6 py-4">
        <div className="flex items-center justify-between w-full">
          <Link to="/" className="flex items-center space-x-2 text-xl font-bold">
            <Package className="w-8 h-8 text-accent-cyan" />
            <span className="bg-gradient-to-r from-white to-accent-cyan bg-clip-text text-transparent">Global Link Logistics</span>
          </Link>

          <div className="flex items-center justify-end space-x-6">
            {user ? (
              <>
                <div className="flex items-center space-x-4">
                  <div className="flex items-center space-x-2">
                    <User className="w-5 h-5" />
                    <span className="text-sm">{user.phone}</span>
                  </div>
                  <Link
                    to="/v2/inbound"
                    className="bg-primary text-white px-6 py-2 rounded-lg hover:bg-primary-light transition font-semibold"
                  >
                    进入控制台
                  </Link>
                  <button
                    onClick={handleLogout}
                    className="flex items-center space-x-1 hover:text-accent-coral transition"
                  >
                    <LogOut className="w-5 h-5" />
                    <span>登出</span>
                  </button>
                </div>
              </>
            ) : (
              <>
                <Link
                  to="/login"
                  className="hover:text-accent-cyan transition"
                >
                  登录
                </Link>
                <Link
                  to="/register"
                  className="bg-primary text-white px-4 py-2 rounded-lg hover:bg-primary-light transition"
                >
                  注册
                </Link>
              </>
            )}
          </div>
        </div>
      </div>
    </nav>
  );
}
