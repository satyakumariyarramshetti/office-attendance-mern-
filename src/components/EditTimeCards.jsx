import React, { useEffect } from "react";
import { FaClock, FaUtensils, FaDoorOpen } from "react-icons/fa";

const DELAY_REASONS = [
  "Late Mark", "Permission", "TOM", "Late Flexi", "Project Requirement",
  "Office Work", "First 50% Leave", "Deputation", "OT Reason",
];

const PERMISSION_TYPES = [
  "Second 50% Leave", "Personal Permission", "Health Issue", "Emergency Permission",
  "Office Work", "Site comments", "TOM", "FLEXI", "Call", "Festival",
  "Project Requirement", "WFH", "Casual Type",
];

const EditTimeCards = ({ record, times, setTimes, saving, onSave, onClose }) => {
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && !saving && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [saving, onClose]);

  const isLate = times.inTime > "09:15";
  const isEarly = !!times.outTime && times.outTime < "18:00";

  const set = (key, value) => setTimes((prev) => ({ ...prev, [key]: value }));

  const timeInput = (key, label) => (
    <label style={{ display: "block", marginTop: 8 }}>
      {label}
      <input
        type="time"
        className="form-control"
        value={times[key] || ""}
        onChange={(e) => set(key, e.target.value)}
      />
    </label>
  );

  const card = (title, Icon, color, children) => (
    <div
      style={{
        border: "1px solid #d6dee8",
        borderTop: `4px solid ${color}`,
        borderRadius: 8,
        padding: 12,
      }}
    >
      <h6 style={{ display: "flex", justifyContent: "space-between" }}>
        {title} <Icon color={color} />
      </h6>
      {children}
    </div>
  );

  return (
    <div
      style={{
        position: "fixed", inset: 0, zIndex: 2000, padding: 16,
        background: "rgba(15, 23, 42, 0.55)",
        display: "flex", alignItems: "center", justifyContent: "center",
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave(record);
        }}
        style={{
          background: "#fff", borderRadius: 12, padding: 20,
          width: "100%", maxWidth: 720, maxHeight: "90vh", overflowY: "auto",
        }}
      >
        <h5>{record.id} - {record.name}</h5>
        <div className="text-muted mb-3">
          {new Date(record.date).toLocaleDateString("en-GB")}, {record.day}
        </div>

        <div
          style={{
            display: "grid", gap: 12, alignItems: "start",
            gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
          }}
        >
          {card("In Time", FaClock, "#155eef", (
            <>
              {timeInput("inTime", "In Time")}
              {isLate && (
                <label style={{ display: "block", marginTop: 8 }}>
                  Delay Reason
                  <select
                    className="form-control"
                    value={times.delayReason || "Late Mark"}
                    onChange={(e) => set("delayReason", e.target.value)}
                  >
                    {DELAY_REASONS.map((r) => <option key={r}>{r}</option>)}
                  </select>
                </label>
              )}
            </>
          ))}

          {card("Lunch Time", FaUtensils, "#d97706", (
            <>
              {timeInput("lunchOut", "Lunch Start")}
              {timeInput("lunchIn", "Lunch End")}
            </>
          ))}

          {card("Out Time", FaDoorOpen, "#dc2626", (
            <>
              {timeInput("outTime", "Out Time")}
              {isEarly && (
                <label style={{ display: "block", marginTop: 8 }}>
                  Permission Type
                  <select
                    className="form-control"
                    value={times.dailyLeaveType || ""}
                    onChange={(e) => set("dailyLeaveType", e.target.value)}
                    required
                  >
                    <option value="">Select Permission</option>
                    {PERMISSION_TYPES.map((p) => <option key={p}>{p}</option>)}
                  </select>
                </label>
              )}
              {isEarly && times.dailyLeaveType === "Site comments" && (
                <label style={{ display: "block", marginTop: 8 }}>
                  Site Comments
                  <input
                    type="text"
                    className="form-control"
                    value={times.siteComments || ""}
                    onChange={(e) => set("siteComments", e.target.value)}
                  />
                </label>
              )}
            </>
          ))}
        </div>

        <div className="d-flex justify-content-end mt-3" style={{ gap: 8 }}>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? "Saving..." : "Save changes"}
          </button>
        </div>
      </form>
    </div>
  );
};

export default EditTimeCards;