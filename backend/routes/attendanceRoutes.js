//backend/routes/attendanceRoutes.js
const express = require('express');
const router = express.Router();
const axios = require('axios');
const Attendance = require('../models/Attendance');
const Staff = require('../models/Staff');
const Holiday = require('../models/Holiday');
const LeaveBalance = require('../models/LeaveBalance');


const isFixedHoliday = (dateStr) => {
  const mmdd = dateStr.substring(5); // Get MM-DD
  const fixed = {
    "01-26": "Republic Day",
    "08-15": "Independence Day",
    "10-02": "Gandhi Jayanti"
  };
  return fixed[mmdd] || null;
};


const isSecondSaturday = (date) => {
  if (date.getDay() !== 6) return false; // Not a Saturday
  const day = date.getDate();
  return day > 7 && day <= 14; // 2nd Saturday always falls between 8th and 14th
};
const isSunday = (date) => date.getDay() === 0;

async function getAddressFromCoordinates(locationString) {
  if (!locationString) return null;
  try {
    const [lat, lon] = locationString.split(',').map(s => s.trim());
    const apiKey = process.env.OPENCAGE_API_KEY;
    const apiUrl = `https://api.opencagedata.com/geocode/v1/json?q=${lat}+${lon}&key=${apiKey}&pretty=1&no_annotations=1`;
    const response = await axios.get(apiUrl);
    if (response.data && response.data.results && response.data.results.length > 0) {
      return response.data.results[0].formatted;
    }
    return locationString;
  } catch (error) {
    console.error("Reverse geocoding failed:", error.message);
    return locationString;
  }
}

function applyLOP(b, days) {
  b.lopLeaves = (b.lopLeaves || 0) - days;
}

async function updateLeaveBalance(employeeId, leaveType, options = {}) {
  const { halfDayReason } = options;

  try {
    const b = await LeaveBalance.findOne({ employeeId });
    if (!b) {
      return { success: false, message: 'Employee not found in leave balance records.' };
    }

    let isLOP = false;
    let message = '';
    let deductedFrom = ''; // To track which leave type was actually used
    let leaveToDeduct = 1; // Default for full day

    // Determine deduction amount for half-day leaves
    if (leaveType === "First Half Leave" || leaveType === "Second Half Leave") {
      leaveToDeduct = 0.5;
    }

    // Leave types that SHOULD NOT deduct anything from core balances
    if (
      leaveType.startsWith('C-Off Leave') ||
      leaveType === 'Travel Leave' ||
      leaveType === 'Client/Site Visit' ||
      leaveType === 'Over-Time Leave'
    ) {
      message = `Your ${leaveType} has been recorded. No leave balance deduction.`;
      // No save needed as no balance change
      return {
        success: true,
        message,
        isLOP: false,
        balances: { // Return current balances without change
          casualLeaves: b.casualLeaves,
          sickLeaves: b.sickLeaves,
          privilegeLeaves: b.privilegeLeaves,
          monthlyLeaveStatus: b.monthlyLeaveStatus,
        }
      };
    }





    /* -------------------------------------------------------------
       HALF DAY LEAVES (First / Second Half)
       Reason must be: Sick Leave / Casual Leave / Privilege Leave / LOP Leave
    --------------------------------------------------------------*/
    if (leaveType === "First Half Leave" || leaveType === "Second Half Leave") {
      if (
        !halfDayReason ||
        !["Sick Leave", "Casual Leave", "Privilege Leave", "LOP Leave"].includes(halfDayReason)
      ) {
        return {
          success: false,
          message: "Half-day reason must be Sick Leave, Casual Leave, Privilege Leave or LOP Leave."
        };
      }

      if (halfDayReason === "LOP Leave") {
        applyLOP(b, leaveToDeduct);
        isLOP = true;
        deductedFrom = 'LOP Leave';
        message = `0.5 day recorded as Loss of Pay (LOP).`;
      } else if (halfDayReason === "Sick Leave") {
        if (b.sickLeaves >= leaveToDeduct) {
          b.sickLeaves -= leaveToDeduct;
          deductedFrom = 'Sick Leave';
          message = `Your ${leaveType} (Sick) has been recorded.`;
        } else if (b.casualLeaves >= leaveToDeduct) { // Fallback to Casual
          b.casualLeaves -= leaveToDeduct;
          deductedFrom = 'Casual Leave';
          message = `Your Sick Leave balance is insufficient. ${leaveToDeduct} day has been deducted from your Casual Leave balance.`;
        } else if (b.privilegeLeaves >= leaveToDeduct) { // Fallback to Privilege
          b.privilegeLeaves -= leaveToDeduct;
          deductedFrom = 'Privilege Leave';
          message = `Your Sick Leave balance is insufficient. ${leaveToDeduct} day has been deducted from your Privilege Leave balance.`;
        } else {
          applyLOP(b, leaveToDeduct);
          isLOP = true;
          deductedFrom = 'LOP Leave';
          message = ` You have insufficient Sick, Casual, and Privilege Leaves. ${leaveToDeduct} day treated as Loss of Pay (LOP).`;
        }
      } else if (halfDayReason === "Casual Leave") {
        if (b.casualLeaves >= leaveToDeduct) {
          b.casualLeaves -= leaveToDeduct;
          deductedFrom = 'Casual Leave';
          message = `Your ${leaveType} (Casual) has been recorded.`;
        } else if (b.privilegeLeaves >= leaveToDeduct) { // Fallback to Privilege
          b.privilegeLeaves -= leaveToDeduct;
          deductedFrom = 'Privilege Leave';
          message = `Your Casual Leave balance is insufficient. ${leaveToDeduct} day has been deducted from your Privilege Leave balance.`;
        } else {
          applyLOP(b, leaveToDeduct);
          isLOP = true;
          deductedFrom = 'LOP Leave';
          message = ` You have insufficient Sick, Casual, and Privilege Leaves. ${leaveToDeduct} day treated as Loss of Pay (LOP).`;
        }
      } else if (halfDayReason === "Privilege Leave") {
        if (b.privilegeLeaves >= leaveToDeduct) {
          b.privilegeLeaves -= leaveToDeduct;
          deductedFrom = 'Privilege Leave';
          message = `Your ${leaveType} (Privilege) has been recorded.`;
        } else if (b.casualLeaves >= leaveToDeduct) { // Fallback to Casual
          b.casualLeaves -= leaveToDeduct;
          deductedFrom = 'Casual Leave';
          message = `Your Privilege Leave balance is insufficient. ${leaveToDeduct} day has been deducted from your Casual Leave balance.`;
        } else {
          applyLOP(b, leaveToDeduct);
          isLOP = true;
          deductedFrom = 'LOP Leave';
          message = ` You have insufficient Sick, Casual, and Privilege Leaves. ${leaveToDeduct} day treated as Loss of Pay (LOP).`;
        }
      }

      await b.save();
      return {
        success: true,
        message,
        isLOP,
        deductedFrom,
        balances: {
          casualLeaves: b.casualLeaves,
          sickLeaves: b.sickLeaves,
          privilegeLeaves: b.privilegeLeaves,
          monthlyLeaveStatus: b.monthlyLeaveStatus,
          lopLeaves: b.lopLeaves,
        }
      };
    }


    /* -------------------------------------------------------------
       FULL DAY LEAVES BASED ON NEW RULES
    --------------------------------------------------------------*/
    // --------- CASUAL LEAVE LOGIC --------- //
    if (leaveType === "Casual Leave") {
      if (b.casualLeaves >= leaveToDeduct) {
        b.casualLeaves -= leaveToDeduct;
        deductedFrom = 'Casual Leave';
        message = `Your Casual Leave has been recorded.`;
      } else if (b.privilegeLeaves >= leaveToDeduct) {
        b.privilegeLeaves -= leaveToDeduct;
        deductedFrom = 'Privilege Leave';
        message = `Your Casual Leave balance is insufficient. ${leaveToDeduct} day has been deducted from your Privilege Leave balance.`;
      } else {
        applyLOP(b, leaveToDeduct);
        isLOP = true;
        deductedFrom = 'LOP Leave';
        message = ` You have insufficient Sick, Casual, and Privilege Leaves. ${leaveToDeduct} day treated as Loss of Pay (LOP).`;
      }
    }

    else if (leaveType === "LOP Leave") {
      b.lopLeaves = (b.lopLeaves || 0) - 1;   // 🔥 minus instead of plus
      isLOP = true;
      deductedFrom = 'LOP Leave';
      message = `1 day recorded as Loss of Pay (LOP).`;
    }

    // --------- PRIVILEGE LEAVE LOGIC --------- //
    else if (leaveType === "Privilege Leave") {
      if (b.privilegeLeaves >= leaveToDeduct) {
        b.privilegeLeaves -= leaveToDeduct;
        deductedFrom = 'Privilege Leave';
        message = `Your Privilege Leave has been recorded.`;
      } else if (b.casualLeaves >= leaveToDeduct) {
        b.casualLeaves -= leaveToDeduct;
        deductedFrom = 'Casual Leave';
        message = `Your Privilege Leave balance is insufficient. ${leaveToDeduct} day has been deducted from your Casual Leave balance.`;
      } else {
        applyLOP(b, leaveToDeduct);
        isLOP = true;
        deductedFrom = 'LOP Leave';
        message = ` You have insufficient Sick, Casual, and Privilege Leaves. ${leaveToDeduct} day treated as Loss of Pay (LOP).`;
      }
    }

    // --------- SICK LEAVE LOGIC --------- //
    else if (leaveType === "Sick Leave") {
      if (b.sickLeaves >= leaveToDeduct) {
        b.sickLeaves -= leaveToDeduct;
        deductedFrom = 'Sick Leave';
        message = `Your Sick Leave has been recorded.`;
      } else if (b.casualLeaves >= leaveToDeduct) {
        b.casualLeaves -= leaveToDeduct;
        deductedFrom = 'Casual Leave';
        message = `Your Sick Leave balance is insufficient. ${leaveToDeduct} day has been deducted from your Casual Leave balance.`;
      } else if (b.privilegeLeaves >= leaveToDeduct) {
        b.privilegeLeaves -= leaveToDeduct;
        deductedFrom = 'Privilege Leave';
        message = `Your Sick Leave balance is insufficient. ${leaveToDeduct} day has been deducted from your Privilege Leave balance.`;
      } else {
        applyLOP(b, leaveToDeduct);
        isLOP = true;
        deductedFrom = 'LOP Leave';
        message = ` You have insufficient Sick, Casual, and Privilege Leaves. ${leaveToDeduct} day treated as Loss of Pay (LOP).`;
      }
    }

    await b.save();
    return {
      success: true,
      message,
      isLOP,
      deductedFrom,
      balances: {
        casualLeaves: b.casualLeaves,
        sickLeaves: b.sickLeaves,
        privilegeLeaves: b.privilegeLeaves,
        monthlyLeaveStatus: b.monthlyLeaveStatus,
        lopLeaves: b.lopLeaves,
      }
    };

  } catch (error) {
    console.error("Error updating leave balance:", error);
    return { success: false, message: 'Error updating leave balance.' };
  }
}


/* ------------------------------------------------------------------
   SAVE / UPDATE ATTENDANCE (MODIFIED)
------------------------------------------------------------------ */
router.post('/save', async (req, res) => {
  let {
    id, date, inTime, lunchOut, lunchIn, outTime, day,
    permissionType, hours, dailyLeaveType, siteComments, leaveType, location,
    inTimeMethod,
    systemInTime,
    systemOutTime,
    delayReason,
    halfDayReason,
    submittedBy
  } = req.body;

  // "1", "1.5", "1.5H", "2 hrs" anni allow cheyyali
  hours = (hours !== undefined && hours !== null && String(hours).trim() !== '')
    ? String(hours).trim()
    : null;

  // Backend validation: number tho start avvali (1, 1.5, 1.5H, 2 hrs)
  if (hours && !/^\d+(\.\d+)?\s*(h|hr|hrs|hour|hours)?$/i.test(hours)) {
    return res.status(400).json({ error: 'Invalid hours format. Use like 1, 1.5, 1.5H or 2 hrs.' });
  }

  // (Optional) Clean number ga save cheyyali ante, ee 2 lines kuda add cheyandi.
  // "1.5H" -> "1.5" ga save avthundi. Original text kavali ante ee 2 lines vaddu.
  if (hours) {
    const parsedHours = parseFloat(hours);
    hours = Number.isFinite(parsedHours) ? String(parsedHours) : null;
  }

  if (!id || !date) {
    return res.status(400).json({ error: 'ID and Date are required' });
  }

  // --- LATE MARK VALIDATION BLOCK --- (keep as is)
  if (inTime && inTime > '09:15') {
    if (!delayReason) {
      return res.status(400).json({ error: 'Delay reason must be provided for late in-time.' });
    }
    const allowedReasons = ['Late Mark', 'Permission', 'Project Requirement', 'TOM', 'Late Flexi', 'First 50% Leave', 'Deputation', 'OT Reason', 'Office Work'];
    if (!allowedReasons.includes(delayReason)) {
      return res.status(400).json({ error: 'Invalid delay reason for late mark.' });
    }
  }

  const submittedDate = new Date(date).setHours(0, 0, 0, 0);
  const today = new Date().setHours(0, 0, 0, 0);
  if (submittedDate > today) {
    return res.status(400).json({ error: 'Attendance for future dates is not allowed.' });
  }

  try {
    const isLeaveCard = !!leaveType;
    const isOutTimeCard =
      typeof outTime !== 'undefined' &&
      typeof dailyLeaveType !== 'undefined' &&
      !leaveType;
    const isPermissionCard =
      permissionType !== undefined &&
      permissionType !== '' &&
      hours !== undefined &&
      hours !== null &&
      hours !== '' &&
      !leaveType;
    const isDailyOnly = !!dailyLeaveType && !leaveType && !permissionType && !outTime; // New logic for only daily status


    let finalDailyLeaveType = isOutTimeCard ? dailyLeaveType : (typeof dailyLeaveType !== 'undefined' ? dailyLeaveType : undefined);
    // ✅ Notice period: LOP / working types matrame allow
    if (isLeaveCard) {
      const noticeStaff = await Staff.findOne({ id: String(id).trim() }).select('noticePeriodStartDate');
      const isAllowedType =
        leaveType.startsWith('C-Off Leave') ||
        ['Travel Leave', 'Client/Site Visit', 'Over-Time Leave', 'LOP Leave'].includes(leaveType);
      const isHalfDay = leaveType === 'First Half Leave' || leaveType === 'Second Half Leave';

      if (noticeStaff && noticeStaff.noticePeriodStartDate) {
        const noticeStr = noticeStaff.noticePeriodStartDate.toISOString().split('T')[0];
        if (date >= noticeStr) {
          if (isHalfDay) {
            if (halfDayReason !== 'LOP Leave') {
              return res.status(403).json({
                error: `🚫 You are in notice period (since ${noticeStr}). Leaves are not available, only LOP is allowed.`
              });
            }
          } else if (!isAllowedType) {
            return res.status(403).json({
              error: `🚫 You are in notice period (since ${noticeStr}). Leaves are not available, only LOP is allowed.`
            });
          }
        }
      }
    }

    let attendance = await Attendance.findOne({ id: String(id).trim(), date });

    if (attendance) {
      // ---- UPDATE EXISTING RECORD ----
      let leaveUpdateResult = null; // Will store the detailed result from updateLeaveBalance

      if (isLeaveCard && !attendance.leaveType) { // Only update balance if a leaveType is being submitted AND it wasn't already a leave
        leaveUpdateResult = await updateLeaveBalance(id, leaveType, { halfDayReason });
        if (!leaveUpdateResult.success) {
          return res.status(400).json({ error: leaveUpdateResult.message });
        }
        attendance.isLOP = leaveUpdateResult.isLOP;
        attendance.leaveType = leaveType;
        attendance.halfDayReason = halfDayReason || null; // Update halfDayReason on attendance record
      }
      // Update other fields as before
      if (typeof inTime !== 'undefined') attendance.inTime = inTime;
      if (typeof inTimeMethod !== 'undefined') attendance.inTimeMethod = inTimeMethod;
      if (typeof systemInTime !== 'undefined') attendance.systemInTime = systemInTime;
      if (typeof lunchOut !== 'undefined') attendance.lunchOut = lunchOut;
      if (typeof lunchIn !== 'undefined') attendance.lunchIn = lunchIn;
      if (typeof outTime !== 'undefined') attendance.outTime = outTime;
      if (typeof systemOutTime !== 'undefined') attendance.systemOutTime = systemOutTime;
      if (typeof day !== 'undefined') attendance.day = day;
      if (typeof siteComments !== 'undefined') attendance.siteComments = siteComments;
      if (typeof delayReason !== 'undefined') {
        attendance.delayReason = delayReason || null;
      }
      // In-time submit chesina login user
      if (submittedBy && inTime && !attendance.inTimeBy) {
        attendance.inTimeBy = submittedBy;
      }
      // Out-time submit chesina login user
      if (submittedBy && outTime && !attendance.outTimeBy) {
        attendance.outTimeBy = submittedBy;
      }

      // Ensure halfDayReason is also updated if present, even if not a new leave submission
      if (typeof halfDayReason !== 'undefined' && isLeaveCard) { // only if it's a leave card submission
        attendance.halfDayReason = halfDayReason || null;
      }


      if (isOutTimeCard) {
        attendance.dailyLeaveType = dailyLeaveType || null;
        // attendance.permissionType = null; // Clear if it was an out-time with dailyLeaveType
        // attendance.hours = null;
      } else if (isPermissionCard) {
        attendance.permissionType = permissionType || null;
        attendance.hours = hours;
        // attendance.dailyLeaveType = null; // Clear if it was a permission card
      } else if (isDailyOnly) {
        attendance.dailyLeaveType = dailyLeaveType || null;
        attendance.permissionType = null;
        attendance.hours = null;
      } else if (typeof finalDailyLeaveType !== 'undefined' && !isLeaveCard) { // For other cases where dailyLeaveType might be sent
        attendance.dailyLeaveType = finalDailyLeaveType;
      }


      await attendance.save();

      // Return the detailed message and balances for leave submissions
      if (isLeaveCard && leaveUpdateResult) {
        return res.json({
          message: leaveUpdateResult.message,
          isLOP: leaveUpdateResult.isLOP,
          balances: leaveUpdateResult.balances,
          deductedFrom: leaveUpdateResult.deductedFrom
        });
      }

      // Fallback for other card types
      const message =
        isOutTimeCard ? 'Out-time recorded. Reason stored as Daily Leave Type.' :
          isPermissionCard ? 'Permission recorded successfully.' :
            isDailyOnly ? 'Daily status recorded successfully.' :
              'Attendance record updated successfully.';

      return res.json({
        message,
        isLOP: attendance.isLOP || false
      });
    } else {
      // ---- CREATE NEW RECORD ----
      let staffName;
      let message = 'Attendance created successfully';
      let isLOP = false;
      let leaveUpdateResult = null; // To store result from updateLeaveBalance
      let currentBalances = null;

      if (isLeaveCard) {
        leaveUpdateResult = await updateLeaveBalance(id, leaveType, { halfDayReason });
        if (!leaveUpdateResult.success) {
          return res.status(400).json({ error: leaveUpdateResult.message });
        }
        staffName = await Staff.findOne({ id: String(id).trim() }).then(s => s ? s.name : 'Unknown Staff'); // Fetch name if not in balance result
        message = leaveUpdateResult.message;
        isLOP = leaveUpdateResult.isLOP;
        currentBalances = leaveUpdateResult.balances; // Get balances for new record response
      } else {
        const staff = await Staff.findOne({ id: String(id).trim() });
        if (!staff) return res.status(400).json({ error: 'Invalid staff ID' });
        staffName = staff.name;
        if (isOutTimeCard) {
          message = 'Out-time recorded. Reason stored as Daily Leave Type.';
        } else if (isPermissionCard) {
          message = 'Permission recorded successfully.';
        } else if (isDailyOnly) {
          message = 'Daily status recorded successfully.';
        } else {
          message = 'Attendance created successfully';
        }
      }

      const address = await getAddressFromCoordinates(location);

      const newAttendance = new Attendance({
        id: String(id).trim(),
        name: staffName,
        date,
        day,
        inTime,
        inTimeMethod,
        systemInTime,
        lunchOut,
        lunchIn,
        outTime,
        systemOutTime,
        permissionType: isPermissionCard ? (permissionType || null) : null,
        hours: isPermissionCard ? hours : undefined,
        dailyLeaveType: isOutTimeCard
          ? (dailyLeaveType || null) // Use dailyLeaveType for outTimeCard
          : (isDailyOnly ? (dailyLeaveType || null) : null), // Use dailyLeaveType if only daily status
        siteComments: siteComments || null,
        leaveType: isLeaveCard ? leaveType : null,
        halfDayReason: isLeaveCard ? (halfDayReason || null) : null,
        location: address,
        delayReason: delayReason || null,
        inTimeBy: inTime ? (submittedBy || null) : null,
        outTimeBy: outTime ? (submittedBy || null) : null,
        isLOP
      });

      await newAttendance.save();

      // Return the detailed message and balances for leave submissions
      if (isLeaveCard && leaveUpdateResult) {
        return res.json({
          message: leaveUpdateResult.message,
          isLOP: leaveUpdateResult.isLOP,
          balances: currentBalances, // Use currentBalances here
          deductedFrom: leaveUpdateResult.deductedFrom
        });
      }

      return res.json({ message, isLOP });
    }

  } catch (error) {
    console.error('Error saving attendance:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
});


// --- API to Add/Import Festival Holidays ---
router.post('/holidays/import', async (req, res) => {
  try {
    const { date, name } = req.body; // Expecting { "date": "2026-03-19", "name": "Ugadi" }
    const newHoliday = new Holiday({ date, name });
    await newHoliday.save();
    res.json({ message: "Holiday added successfully" });
  } catch (err) {
    res.status(400).json({ error: "Holiday for this date already exists or invalid data" });
  }
});

// --- API to Get All Festival Holidays (For Admin to see/delete) ---
router.get('/holidays/all', async (req, res) => {
  const holidays = await Holiday.find().sort({ date: 1 });
  res.json(holidays);
});

router.patch('/time', async (req, res) => {
  const { id, date, name, day, inTime, lunchOut, lunchIn, outTime } = req.body;
  const timeFields = { inTime, lunchOut, lunchIn, outTime };

  if (!id || !date || !name || !day) {
    return res.status(400).json({ error: 'ID, date, name, and day are required' });
  }

  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    Number.isNaN(new Date(`${date}T00:00:00`).getTime())
  ) {
    return res.status(400).json({ error: 'A valid date is required' });
  }

  for (const [field, value] of Object.entries(timeFields)) {
    if (
      typeof value !== 'string' ||
      (value !== '' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(value))
    ) {
      return res.status(400).json({ error: `Invalid ${field} value` });
    }
  }

    const todayIST = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  if (date > todayIST) {
    return res.status(400).json({ error: 'Future date entry is not allowed' });
  }

  const extra = {};
  for (const field of ['delayReason', 'dailyLeaveType', 'siteComments']) {
    if (typeof req.body[field] === 'string') {
      extra[field] = req.body[field] || null;
    }
  }

  if (outTime && outTime < '18:00' && 'dailyLeaveType' in extra && !extra.dailyLeaveType) {
    return res.status(400).json({ error: 'Permission type is required before 6:00 PM' });
  }



  try {
    const updatedAttendance = await Attendance.findOneAndUpdate(
      { id: String(id).trim(), date },
      {
        $set: {
          ...Object.fromEntries(
            Object.entries(timeFields).map(([field, value]) => [field, value || null]),
          ),
          ...extra,
        },
        $setOnInsert: { name, day },
      },
      { new: true, upsert: true, runValidators: true },
    );

    res.json(updatedAttendance);
  } catch (error) {
    console.error('Error updating attendance times:', error);
    res.status(500).json({ error: 'Failed to update attendance times' });
  }
});

/* ------------------------------------------------------------------
   ADMIN: GET ALL ATTENDANCE (WITH DYNAMIC CALENDAR & HOLIDAYS)
------------------------------------------------------------------ */

router.get('/all', async (req, res) => {
  try {
    // Optional ?from=YYYY-MM-DD : aa date nunchi matrame records (fast first load)
    const { from, to } = req.query;
    const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
    const hasFrom = isDate(from);
    const hasTo = isDate(to);
    // Leave Records page kosam: leave unna records matrame (fast)
    if (req.query.leavesOnly === '1') {
      const leaveFilter = { leaveType: { $nin: [null, ''] } };
      if (hasFrom || hasTo) {
        leaveFilter.date = {};
        if (hasFrom) leaveFilter.date.$gte = from;
        if (hasTo) leaveFilter.date.$lte = to;
      }

      const leaveRecords = await Attendance.find(leaveFilter)
        .select('id name date day leaveType halfDayReason isLOP')
        .sort({ date: -1 })
        .lean();

      return res.json(leaveRecords);
    }

    const allStaff = await Staff.find({ status: { $ne: "Inactive employee" } });
    const filter = {};
    if (hasFrom || hasTo) {
      filter.date = {};
      if (hasFrom) filter.date.$gte = from;
      if (hasTo) filter.date.$lte = to;
    }
    let records = await Attendance.find(filter).sort({ date: -1 }).lean();
    const Holiday = require('../models/Holiday');
    const festivalHolidays = await Holiday.find();

    let recordMap = new Map();
    records.forEach(r => recordMap.set(r.id + "_" + r.date, r));

    let festMap = new Map();
    festivalHolidays.forEach(h => festMap.set(h.date, h.name));

    let finalList = [...records];

    // --- కేవలం ఈరోజు వరకు మాత్రమే రేంజ్ సెట్ చేయడం ---
    const startDate = hasFrom ? new Date(`${from}T00:00:00`) : new Date(2024, 0, 1);
    let endDate = new Date(); // default: today
    if (hasTo) {
      const toDate = new Date(`${to}T00:00:00`);
      if (toDate < endDate) endDate = toDate; // future dates ki holiday rows generate cheyyam
    }
    for (let d = new Date(startDate); d <= endDate; d.setDate(d.getDate() + 1)) {
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      const dateStr = `${yyyy}-${mm}-${dd}`;

      const dayName = d.toLocaleDateString("en-US", { weekday: "long" });

      let holidayName = isFixedHoliday(dateStr);
      if (!holidayName && isSunday(d)) holidayName = "SUNDAY";
      if (!holidayName && isSecondSaturday(d)) holidayName = "2nd SATURDAY";
      if (!holidayName) holidayName = festMap.get(dateStr);

      if (holidayName) {
        allStaff.forEach(staff => {
          const key = staff.id + "_" + dateStr;
          if (!recordMap.has(key)) {
            finalList.push({
              id: staff.id,
              name: staff.name,
              date: dateStr,
              day: dayName,
              holidayName: holidayName,
              isLOP: false,
              inTime: null, outTime: null, lunchIn: null, lunchOut: null,
              dailyLeaveType: null, permissionType: null, hours: null
            });
          } else {
            const rec = recordMap.get(key);
            rec.holidayName = holidayName;
          }
        });
      }
    }

    finalList.sort((a, b) => new Date(b.date) - new Date(a.date));
    res.json(finalList);

  } catch (error) {
    console.error('Error fetching attendance records:', error);
    res.status(500).json({ error: 'Failed to fetch attendance records' });
  }
});
/* ------------------------------------------------------------------
   Today's summary (Updated to use DB Holidays)
------------------------------------------------------------------ */
router.get('/today', async (req, res) => {
  try {
    const todayDate = new Date().toISOString().split('T')[0];
    const cutoffTime = "09:15";

    const allStaff = await Staff.find({ status: { $ne: "Inactive employee" } });
    const todaysAttendance = await Attendance.find({ date: todayDate });
    const presentIds = new Set(todaysAttendance.map(a => a.id));

    // కొత్త లాజిక్: ఈరోజు హాలిడేనా కాదా అని DB లో చెక్ చేయడం
    const festivalHolidays = await Holiday.find();
    const festMatch = festivalHolidays.find(h => h.date === todayDate);
    const fixedName = isFixedHoliday(todayDate);
    const d = new Date(todayDate);

    let currentHoliday = fixedName || (festMatch ? festMatch.name : null);
    if (!currentHoliday && isSunday(d)) currentHoliday = "SUNDAY";
    if (!currentHoliday && isSecondSaturday(d)) currentHoliday = "2nd SATURDAY";

    let presents = todaysAttendance.map(att => ({
      id: att.id, name: att.name, inTime: att.inTime, day: att.day,
      outTime: att.outTime, leaveType: att.leaveType, delayReason: att.delayReason
    }));

    let absents = allStaff
      .filter(staff => !presentIds.has(staff.id))
      .map(st => ({
        id: st.id, name: st.name, department: st.department, status: st.status,
        leaveType: currentHoliday || null // హాలిడే ఉంటే ఆ పేరు చూపిస్తుంది
      }));

    const lateComers = presents.filter(att => att.inTime && att.inTime > cutoffTime);

    res.json({
      count: { presents: presents.length, absents: absents.length, lateComers: lateComers.length },
      presents, absents, lateComers,
      isHolidayToday: !!currentHoliday,
      holidayName: currentHoliday
    });
  } catch (err) {
    res.status(500).json({ error: "Server error" });
  }
});


/* ------------------------------------------------------------------
   Get attendance by ID + Date (unchanged)
------------------------------------------------------------------ */
router.post('/getByIdDate', async (req, res) => {
  try {
    const { id, date } = req.body;
    if (!id || !date) {
      return res.status(400).json({ error: 'Staff ID and Date are required.' });
    }
    const attendance = await Attendance.findOne({ id: String(id).trim(), date });
    if (!attendance) {
      return res.status(404).json({ message: 'No attendance record found for this ID and date.' });
    }
    res.status(200).json(attendance);
  } catch (error) {
    console.error("Error in /getByIdDate route:", error);
    res.status(500).json({ error: 'Internal server error' });
  }
});
/* ------------------------------------------------------------------
   Get all attendance for a specific ID (Updated to use DB Holidays)
------------------------------------------------------------------ */
router.get('/:id', async (req, res) => {
  const employeeId = req.params.id;
  try {
    const staff = await Staff.findOne({ id: employeeId });
    if (!staff) return res.status(404).json({ message: 'Employee ID not found.' });

    const attendance = await Attendance.find({ id: employeeId });
    const festivalHolidays = await Holiday.find();
    const recordedDates = new Set(attendance.map(a => a.date));
    const generatedRecords = [];
    const today = new Date();
    const startDate = new Date(2024, 0, 1);

    for (let d = new Date(startDate); d <= today; d.setDate(d.getDate() + 1)) {
      const dateStr = d.toISOString().split('T')[0];
      if (recordedDates.has(dateStr)) continue;

      let hName = isFixedHoliday(dateStr) || (isSunday(d) ? "SUNDAY" : null) || (isSecondSaturday(d) ? "2nd SATURDAY" : null);
      const fest = festivalHolidays.find(fh => fh.date === dateStr);
      if (fest) hName = fest.name;

      if (hName) {
        generatedRecords.push({
          id: employeeId, name: staff.name, date: dateStr,
          day: d.toLocaleDateString('en-US', { weekday: 'long' }),
          holidayName: hName, isLOP: false
        });
      }
    }
    res.json([...attendance, ...generatedRecords].sort((a, b) => new Date(b.date) - new Date(a.date)));
  } catch (err) {
    res.status(500).json({ message: 'Server error' });
  }
});

/* ------------------------------------------------------------------
   Identification (Password) Attendance (Updated to use DB Holidays)
------------------------------------------------------------------ */
router.post('/my-attendance', async (req, res) => {
  const { identification } = req.body;
  try {
    const staff = await Staff.findOne({ identification: identification.trim() });
    if (!staff || staff.status === "Inactive employee") return res.status(403).json({ error: 'Access Denied' });

    const employeeId = staff.id;
    const attendance = await Attendance.find({ id: employeeId });
    const festivalHolidays = await Holiday.find();

    const recordedDates = new Set(attendance.map(a => a.date));
    const generatedRecords = [];
    const today = new Date();
    const startDate = new Date(2024, 0, 1);

    // లూప్ తిప్పడం
    for (let d = new Date(startDate); d <= today; d.setDate(d.getDate() + 1)) {
      // డేట్ ని పక్కాగా YYYY-MM-DD ఫార్మాట్ లోకి మార్చడం
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      const dateStr = `${yyyy}-${mm}-${dd}`;

      if (recordedDates.has(dateStr)) continue;

      // డే కనుక్కోవడం
      const dayName = d.toLocaleDateString("en-US", { weekday: "long" });

      let hName = isFixedHoliday(dateStr);
      if (!hName && isSunday(d)) hName = "SUNDAY";
      if (!hName && isSecondSaturday(d)) hName = "2nd SATURDAY";

      const fest = festivalHolidays.find(fh => fh.date === dateStr);
      if (fest) hName = fest.name;

      if (hName) {
        generatedRecords.push({
          id: employeeId,
          name: staff.name,
          date: dateStr,
          day: dayName,
          holidayName: hName,
          isLOP: false
        });
      }
    }

    const finalRecords = [...attendance, ...generatedRecords].sort((a, b) => new Date(b.date) - new Date(a.date));
    res.json({ records: finalRecords, staffName: staff.name, staffId: staff.id });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});
/* ------------------------------------------------------------------
   Privilege Leave Accrual Helpers - FIXED VERSION
------------------------------------------------------------------ */
const WORKING_LEAVE_TYPES = new Set([
  'C-Off Leave',
  'C-Off Leave (Sunday / Holiday)',
  'Travel Leave',
  'Client/Site Visit',
  'Client / Site Visit Leave',
  'Over-Time Leave'
]);
async function getWorkingDaysStats(employeeId, startDate, noticeStartDate = null) {
  let endDate = new Date().toISOString().split('T')[0];

  // ✅ NEW: Notice period start ki mundu roju varake count cheyyali
  if (noticeStartDate) {
    const d = new Date(noticeStartDate);
    d.setUTCDate(d.getUTCDate() - 1);
    const dayBefore = d.toISOString().split('T')[0];
    if (dayBefore < endDate) endDate = dayBefore;
  }

  const records = await Attendance.find({
    id: employeeId,
    date: { $gte: startDate, $lte: endDate }
  }).sort({ date: 1 });

  let totalWorkingDays = 0;
  for (const rec of records) {
    if (rec.holidayName) continue;

    if (rec.leaveType && WORKING_LEAVE_TYPES.has(rec.leaveType)) {
      totalWorkingDays += 1;
    } else if (rec.leaveType === 'First Half Leave' || rec.leaveType === 'Second Half Leave') {
      totalWorkingDays += 0.5;
    } else if (rec.dailyLeaveType === 'First Half Leave' || rec.dailyLeaveType === 'Second Half Leave') {
      totalWorkingDays += 0.5;
    } else if (rec.inTime || rec.outTime) {
      totalWorkingDays += 1;
    }
  }

  const earnedPrivilegeLeaves = Math.floor(totalWorkingDays / 20);
  return { totalWorkingDays, earnedPrivilegeLeaves };
}



async function ensurePrivilegeLeaveAccrualForEmployee(employeeId) {
  console.log(`🔄 Processing PL for senior: ${employeeId}`);

  // 1. AUTO-CREATE Staff if missing (FIXED with dummy email)
  let staff = await Staff.findOne({ id: employeeId });
  if (!staff) {
    const lb = await LeaveBalance.findOne({ employeeId });
    if (lb) {
      staff = await Staff.create({
        id: employeeId,
        name: lb.name,
        role: lb.role,
        email: `${employeeId.toLowerCase()}@company.com`, // FIX: Adding dummy email
        department: "General",
        designation: "Staff"
      });
      console.log(`✅ Auto-created Staff for: ${employeeId}`);
    }
  }

  const lb = await LeaveBalance.findOne({ employeeId });
  // Check for role AND the new seniorPromotionDate
  if (!lb || lb.role !== 'senior' || !lb.seniorPromotionDate) {
    console.log(`❌ Not a senior with a promotion date: ${employeeId}`);
    return null;
  }

  if (lb.plCreditedFromWorkingDays == null) {
    lb.plCreditedFromWorkingDays = 0;
    await lb.save();
  }

  // Use seniorPromotionDate as the start date
  const startDate = lb.seniorPromotionDate.toISOString().split('T')[0];
  const noticeStart = staff && staff.noticePeriodStartDate ? staff.noticePeriodStartDate : null;   // ✅ NEW
  const { totalWorkingDays, earnedPrivilegeLeaves } = await getWorkingDaysStats(employeeId, startDate, noticeStart);
  const alreadyCredited = lb.plCreditedFromWorkingDays || 0;
  const toCredit = earnedPrivilegeLeaves - alreadyCredited;

  let newlyCredited = 0;
  if (toCredit > 0) {
    lb.privilegeLeaves += toCredit;
    lb.plCreditedFromWorkingDays += toCredit;

    // 🔥 Add history record
    lb.plCreditHistory.push({
      creditedOn: new Date(),
      daysCredited: toCredit
    });

    await lb.save();
    newlyCredited = toCredit;
    console.log(`💰 Credited ${toCredit} PL to ${employeeId} starting from ${startDate}`);
  }

  return {
    employeeId,
    name: lb.name,
    role: lb.role,
    totalWorkingDays,
    earnedPrivilegeLeaves,
    alreadyCredited: lb.plCreditedFromWorkingDays,
    newlyCredited,
    currentPrivilegeLeaves: lb.privilegeLeaves,
    plCreditHistory: lb.plCreditHistory || []
  };
}

async function recalcPrivilegeLeaveForAllSeniors() {
  const seniors = await LeaveBalance.find({ role: 'senior' });
  console.log(`👥 Found ${seniors.length} seniors in LeaveBalance`);

  const result = [];
  for (const s of seniors) {
    const r = await ensurePrivilegeLeaveAccrualForEmployee(s.employeeId);
    if (r) result.push(r);
  }
  return result;
}

/* ------------------------------------------------------------------
   API Routes - UNCHANGED
------------------------------------------------------------------ */
router.get('/privilege-leaves/details', async (req, res) => {
  try {
    const data = await recalcPrivilegeLeaveForAllSeniors();

    // ✅ NEW: mark each senior as inactive or active
    const inactiveStaff = await Staff.find({ status: "Inactive employee" }).select("id");
    const inactiveIds = new Set(inactiveStaff.map((s) => s.id));
    const dataWithStatus = data.map((d) => ({
      ...d,
      isInactive: inactiveIds.has(d.employeeId),
    }));

    res.status(200).json({
      message: 'Privilege Leave accrual recalculated successfully.',
      data: dataWithStatus,
    });
  } catch (err) {
    console.error('Error in /privilege-leaves/details:', err);
    res.status(500).json({ message: 'Error calculating privilege leaves.', error: err.message });
  }
});

router.post('/privilege-leaves/recalc', async (req, res) => {
  try {
    const data = await recalcPrivilegeLeaveForAllSeniors();
    res.status(200).json({
      message: 'Privilege Leave accrual recalculated for all seniors.',
      data,
    });
  } catch (err) {
    console.error('Error in /privilege-leaves/recalc:', err);
    res.status(500).json({ message: 'Error recalculating privilege leaves.', error: err.message });
  }
});

router.post('/privilege-leaves/recalc/:employeeId', async (req, res) => {
  try {
    const { employeeId } = req.params;
    const info = await ensurePrivilegeLeaveAccrualForEmployee(employeeId);
    if (!info) {
      return res.status(404).json({ message: 'Employee not found or not a senior.' });
    }
    res.status(200).json({
      message: 'Privilege Leave accrual updated for employee.',
      data: info,
    });
  } catch (err) {
    console.error('Error in /privilege-leaves/recalc/:employeeId:', err);
    res.status(500).json({ message: 'Error recalculating privilege leaves.', error: err.message });
  }
});


/* ------------------------------------------------------------------
   🔥 RESET ALL LOP LEAVES (ADMIN ACTION)
------------------------------------------------------------------ */
router.put('/reset-lop-leaves', async (req, res) => {
  try {
    await LeaveBalance.updateMany({}, { $set: { lopLeaves: 0 } });

    res.status(200).json({
      success: true,
      message: 'All LOP leaves have been reset to 0 successfully.'
    });

  } catch (error) {
    console.error('Error resetting LOP leaves:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to reset LOP leaves.'
    });
  }
});



/* -------------------------------------------------------
   📊 Get Month-wise Leave Summary for Employee
------------------------------------------------------- */
router.get('/monthly-summary/:id', async (req, res) => {
  try {
    const employeeId = req.params.id;

    const records = await Attendance.find({
      id: employeeId,
      leaveType: { $ne: null }
    });

    const summary = {};

    records.forEach(rec => {
      const dateObj = new Date(rec.date);
      const month = dateObj.toLocaleString("en-US", { month: "long" });
      const year = dateObj.getFullYear();
      const key = `${month} ${year}`;

      if (!summary[key]) {
        summary[key] = {
          Casual: 0,
          Sick: 0,
          Privilege: 0,
          LOP: 0
        };
      }

      const leaveDays =
        rec.leaveType === "First Half Leave" ||
          rec.leaveType === "Second Half Leave"
          ? 0.5
          : 1;

      if (rec.isLOP) {
        summary[key].LOP += leaveDays;
      } else if (rec.leaveType === "Casual Leave") {
        summary[key].Casual += leaveDays;
      } else if (rec.leaveType === "Sick Leave") {
        summary[key].Sick += leaveDays;
      } else if (rec.leaveType === "Privilege Leave") {
        summary[key].Privilege += leaveDays;
      }
    });

    res.json(summary);

  } catch (error) {
    console.error("Error fetching monthly summary:", error);
    res.status(500).json({ error: "Server error" });
  }
});


router.recalcPrivilegeLeaveForAllSeniors = recalcPrivilegeLeaveForAllSeniors;





module.exports = router;
