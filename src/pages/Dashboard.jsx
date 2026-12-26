import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import Sidebar from '../components/Sidebar';
import Header from '../components/Header';
import StaffDetails from '../components/StaffDetails';
import TodayAttendance from '../components/TodayAttendance';
import AttendanceSheet from '../components/AttendanceSheet';
// import Payslip from '../components/Payslip';
import LeaveRecord from '../components/LeaveRecord';
import LeaveBalance from '../components/LeaveBalance';
import MonthlyDetails from '../components/MonthlyDetails';
import './Dashboard.css';
import UsersManagement from '../components/UsersManagement';
import Wishflow from '../components/Wishflow';

const Dashboard = () => {
  // Refresh chesina same page lo undadaniki
  const [section, setSection] = useState(
    () => sessionStorage.getItem('adminSection') || 'staff',
  );
  const navigate = useNavigate();

  useEffect(() => {
    sessionStorage.setItem('adminSection', section);
  }, [section]);

  const handleLogout = () => {
    localStorage.removeItem('adminToken');
    sessionStorage.removeItem('adminSection');
    navigate('/login');
  };

  return (
    <div className="dashboard-container">
      <Sidebar onSelect={setSection} selected={section} />
      <div className="main-section">
        <Header onLogout={handleLogout} />
        <div className="content">
          {section === 'staff' && <StaffDetails />}
          {section === 'today' && <TodayAttendance />}
          {section === 'sheet' && <AttendanceSheet />}
          {section === 'leaveRecord' && <LeaveRecord />}
          {section === 'leaveBalance' && <LeaveBalance />}
          {/* {section === 'payslip' && <Payslip/>} */}
          {section === 'monthly' && <MonthlyDetails />}
          {section === 'users' && <UsersManagement />}
          {section === 'wishflow' && <Wishflow />}
        </div>
      </div>
    </div>
  );
};

export default Dashboard;