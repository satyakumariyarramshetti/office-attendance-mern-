//backend/models/Attendance.js
const mongoose = require('mongoose');

const AttendanceSchema = new mongoose.Schema({
  id: { type: String, required: true },
  name: { type: String, required: true },
  date: { type: String, required: true },
  day: { type: String, required: true },
  inTime: { type: String },
  inTimeMethod: { type: String }, 
  systemInTime: { type: String }, 
  delayReason: { type: String, default: null },
  lunchIn: { type: String },
  lunchOut: { type: String },
  outTime: { type: String },
  systemOutTime: { type: String },
  permissionType: { type: String }, 
  hours: { type: String, default: '' },  
  dailyLeaveType: { type: String ,default:null},
  
  siteComments: { type: String, default: null }, 
  leaveType: { type: String,default:null },
  halfDayReason: { type: String,default:null },
    location: { type: String },
  inTimeBy: { type: String, default: null },
  outTimeBy: { type: String, default: null },  // --- NEW FIELD ---
  // This flag will be true if the leave was taken without a positive balance.
  isLOP: { type: Boolean, default: false },
});


AttendanceSchema.index({ id: 1, date: 1 }, { unique: true });

// Month/date range queries kosam (Monthly Details, Attendance Sheet)
AttendanceSchema.index({ date: -1 });

// Leave Records page kosam (leaveType unna records, date wise)
AttendanceSchema.index({ date: -1, leaveType: 1 });

AttendanceSchema.index({
    id: 1,
    date: -1,
    inTime: 1
});


AttendanceSchema.index(
  { id: 1, leaveType: 1, date: -1 }, 
  { 
    partialFilterExpression: { leaveType: { $gt: null } } 
  }
);
module.exports = mongoose.model('Attendance', AttendanceSchema);
