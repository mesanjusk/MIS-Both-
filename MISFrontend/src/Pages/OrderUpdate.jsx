// src/Pages/OrderUpdate.jsx
import { useState, useEffect, useMemo, useRef } from "react";
import axios from "../apiClient.js";
import toast from "react-hot-toast";

import OrderHeader from "../Components/OrderHeader";
import WebsiteOrderInfo from "../Components/orders/WebsiteOrderInfo";
import StatusTable from "../Components/StatusTable";
import InvoiceModal from "../Components/InvoiceModal";

// ✅ NEW: open UpdateDelivery inside modal
import UpdateDelivery from "./updateDelivery";
import { ORDER_STAGES, STAGE_LABELS } from "../constants/orderStages";
import { assignOrderToUser } from "../services/orderService";
import { fetchUsers } from "../services/userService";
import { useAuth } from "../context/AuthContext";

function toYmd(v) {
  if (!v) return "";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return "";
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

const norm = (s) => String(s || "").trim().toLowerCase();

// ✅ enquiry detection (current stage only, fallback Type)
const isEnquiryTask = (task) => {
  const t = norm(task);
  return t === "enquiry" || t === "enquiries" || t === "inquiry" || t === "lead";
};

export default function OrderUpdate({
  order = {},
  onClose = () => {},
  onOrderPatched = () => {},
  onOrderReplaced = () => {},
  startWithInvoice = false,
}) {
  const { userName: currentUserName } = useAuth();
  const [notes, setNotes] = useState([]);
  const [users, setUsers] = useState([]);
  const [assigning, setAssigning] = useState(false);
  const [taskGroups, setTaskGroups] = useState([]);
  const [selectedTaskGroups, setSelectedTaskGroups] = useState([]);
  const [taskOptions, setTaskOptions] = useState([]);
  const [isAdvanceChecked, setIsAdvanceChecked] = useState(false);
  const [busyStep, setBusyStep] = useState({});
  const [saving, setSaving] = useState(false);

  // Invoice modal state
  const [showInvoice, setShowInvoice] = useState(startWithInvoice);

  // ✅ UpdateDelivery modal state
  const [showUpdateDelivery, setShowUpdateDelivery] = useState(false);

  const [values, setValues] = useState({
    id: order?._id || "",
    Customer_name: order?.Customer_name || order?.customerName || "",
    Order_uuid: order?.Order_uuid || "",
    Order_Number: order?.Order_Number || "",
    Customer_uuid: order?.Customer_uuid || "",
    Remark: order?.orderNote || order?.Remark || "",
    Delivery_Date: toYmd(order?.highestStatusTask?.Delivery_Date) || "",
    Task: order?.highestStatusTask?.Task || "",
    CreatedAt: toYmd(order?.highestStatusTask?.CreatedAt) || toYmd(new Date()),
    Status: Array.isArray(order?.Status) ? order.Status : [],
    Steps: Array.isArray(order?.Steps) ? order.Steps : [],
    Items: Array.isArray(order?.Items) ? order.Items : [],
    workflowSteps: Array.isArray(order?.workflowSteps) ? order.workflowSteps : [],
    workRows: Array.isArray(order?.workRows) ? order.workRows : [],
    stage: order?.stage || "",
  });

  const [busyWorkflowStep, setBusyWorkflowStep] = useState({});
  const [busyWorkRow, setBusyWorkRow] = useState({});

  const markWorkRowConsumed = async (workRow) => {
    const orderUuid = values.Order_uuid;
    const remaining = Number(workRow.requiredQty || 0) - Number(workRow.consumedQty || 0);
    if (!orderUuid || !workRow.workRowId || remaining <= 0) return;
    setBusyWorkRow((b) => ({ ...b, [workRow.workRowId]: true }));
    try {
      const res = await axios.patch(
        `/api/orders/orders/${orderUuid}/workrows/${workRow.workRowId}/consume`,
        { qty: remaining }
      );
      const updated = res?.data?.result;
      if (updated) {
        setValues((v) => ({
          ...v,
          workRows: Array.isArray(updated.workRows) ? updated.workRows : v.workRows,
        }));
        onOrderPatched(updated);
      }
      toast.success("Marked consumed");
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to mark consumed");
    } finally {
      setBusyWorkRow((b) => ({ ...b, [workRow.workRowId]: false }));
    }
  };

  const markWorkflowStepDone = async (stepId) => {
    const orderUuid = values.Order_uuid;
    if (!orderUuid || !stepId) return;
    setBusyWorkflowStep((b) => ({ ...b, [stepId]: true }));
    try {
      const res = await axios.patch(
        `/api/workflow-templates/orders/${orderUuid}/steps/${stepId}/done`
      );
      const updated = res?.data?.result;
      if (updated) {
        setValues((v) => ({
          ...v,
          workflowSteps: Array.isArray(updated.workflowSteps) ? updated.workflowSteps : v.workflowSteps,
          stage: updated.stage || v.stage,
        }));
        onOrderPatched(updated);
      }
      toast.success("Step marked done");
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to mark step done");
    } finally {
      setBusyWorkflowStep((b) => ({ ...b, [stepId]: false }));
    }
  };

  // ✅ disable UpdateDelivery for enquiries (current task only, fallback Type)
  const isEnquiry = useMemo(() => {
    const current = values?.Task;
    if (String(current || "").trim()) return isEnquiryTask(current);
    return isEnquiryTask(order?.Type);
  }, [values?.Task, order?.Type]);

  /* ---------------- Load ALL task groups ---------------- */
  useEffect(() => {
    let mounted = true;
    axios
      .get("/api/taskgroup/GetTaskgroupList")
      .then((res) => {
        if (!mounted) return;
        if (!res.data?.success) {
          setTaskGroups([]);
          setTaskOptions(["Packing", "Delivery", "Billing"]);
          return;
        }
        const groups = res.data.result || [];
        setTaskGroups(groups);
        const opts =
          groups
            .map((tg) => tg.Task_group_name || tg.Task_group)
            .filter(Boolean) || [];
        setTaskOptions(opts.length ? opts : ["Packing", "Delivery", "Billing"]);
      })
      .catch(() => {
        if (!mounted) return;
        setTaskGroups([]);
        setTaskOptions(["Packing", "Delivery", "Billing"]);
      });
    return () => {
      mounted = false;
    };
  }, []);

  /* ---------------- Notes for this order ---------------- */
  useEffect(() => {
    if (!values.Order_uuid) return setNotes([]);
    let mounted = true;
    axios
      .get(`/api/note/${values.Order_uuid}`)
      .then((res) => {
        if (!mounted) return;
        setNotes(res.data?.success ? res.data.result : []);
      })
      .catch(() => {
        if (!mounted) return;
        setNotes([]);
      });
    return () => {
      mounted = false;
    };
  }, [values.Order_uuid]);

  /* ---------------- Users for the Assigned-To reassign control ---------------- */
  useEffect(() => {
    let mounted = true;
    fetchUsers()
      .then((res) => {
        if (!mounted) return;
        setUsers(res?.data?.result || []);
      })
      .catch(() => {
        if (!mounted) return;
        setUsers([]);
      });
    return () => {
      mounted = false;
    };
  }, []);

  // Same field the "Team pending tasks" home widget reads (Status[].Assigned),
  // so both screens show/act on the identical assignment.
  const currentAssignee = useMemo(() => {
    const list = Array.isArray(values.Status) ? values.Status : [];
    const latest = list.length ? list[list.length - 1] : null;
    const name = latest?.Assigned;
    return name && name !== "None" ? name : "Unassigned";
  }, [values.Status]);

  const handleReassign = async (event) => {
    const choice = event.target.value;
    event.target.value = "";
    if (!choice || !values?.id || assigning) return;
    setAssigning(true);
    try {
      const res = await assignOrderToUser(values.id, {
        assignedTo: choice,
        assignedBy: currentUserName,
      });
      const updated = res?.data?.order;
      if (updated) {
        setValues((v) => ({
          ...v,
          Status: Array.isArray(updated.Status) ? updated.Status : v.Status,
          stage: updated.stage || v.stage,
        }));
        onOrderReplaced(updated);
      }
      toast.success("Assignment updated.");
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to update assignment.");
    } finally {
      setAssigning(false);
    }
  };

  /* ---------------- Item Remarks just below the name ---------------- */
  const itemRemarks = useMemo(() => {
    const items = Array.isArray(values.Items) ? values.Items : [];
    return items
      .map((it, idx) => {
        const itemName =
          String(it?.Item ?? it?.item ?? "").trim() || `Item ${idx + 1}`;
        const remark = String(it?.Remark ?? it?.remark ?? "").trim();
        return remark ? { itemName, remark } : null;
      })
      .filter(Boolean);
  }, [values.Items]);

  /* ---------------- PRE-SELECT steps from DB (uuid or normalized label) ---------------- */
  useEffect(() => {
    const groups = (taskGroups || []).filter((tg) => Number(tg.Id) === 1);
    const steps = Array.isArray(values.Steps) ? values.Steps : [];

    if (!groups.length || !steps.length) {
      setSelectedTaskGroups([]);
      return;
    }

    const stepUuidSet = new Set(
      steps
        .map((s) => String(s?.uuid || s?.Task_group_uuid || s?._id || "").trim())
        .filter(Boolean)
    );

    const stepLabelNormSet = new Set(
      steps
        .map((s) =>
          norm(
            s?.label ||
              s?.Task_group_name ||
              s?.Task_group ||
              s?.normLabel ||
              ""
          )
        )
        .filter(Boolean)
    );

    const preselected = [];
    for (const tg of groups) {
      const uuid = String(tg.Task_group_uuid || "").trim();
      if (!uuid) continue;
      const lblNorm = norm(tg.Task_group_name || tg.Task_group || "");
      if (stepUuidSet.has(uuid) || stepLabelNormSet.has(lblNorm)) {
        preselected.push(uuid);
      }
    }

    setSelectedTaskGroups(preselected);
  }, [taskGroups, values.Steps]);

  /* ---------------- Close on ESC ---------------- */
  // Keep a ref so the listener never needs to be re-registered when onClose changes.
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);
  useEffect(() => {
    const onKeyDown = (e) => { if (e.key === "Escape") onCloseRef.current?.(); };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  /* ---------------- Resolve Customer_name from UUID if missing ---------------- */
  useEffect(() => {
    if (values.Customer_name || !values.Customer_uuid) return;
    let mounted = true;
    axios
      .get("/api/customers/GetCustomerList")
      .then((res) => {
        if (!mounted) return;
        const customers = res.data?.result || [];
        const match = customers.find((c) => c.Customer_uuid === values.Customer_uuid);
        if (match?.Customer_name) {
          setValues((v) => ({ ...v, Customer_name: match.Customer_name }));
        }
      })
      .catch(() => {});
    return () => { mounted = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- typing in the name field must not refetch the list
  }, [values.Customer_uuid]);

  /* ---------------- Handlers ---------------- */
  const handleChangeTask = (task) => {
    setValues((prev) => ({ ...prev, Task: task }));
  };

  const handleAdvanceCheckboxChange = () => {
    setIsAdvanceChecked((prev) => {
      const next = !prev;
      setValues((v) => ({
        ...v,
        Delivery_Date: next ? v.Delivery_Date || toYmd(new Date()) : "",
      }));
      return next;
    });
  };

  // 🔁 Toggle a single step immediately: add on check, remove on uncheck (DB writes)
  const toggleStep = async (tg) => {
    const uuid = tg.Task_group_uuid;
    if (!uuid || busyStep[uuid]) return;

    const label = tg.Task_group_name || tg.Task_group || "Unnamed Group";
    const willCheck = !selectedTaskGroups.includes(uuid);

    // Optimistic UI
    setBusyStep((b) => ({ ...b, [uuid]: true }));
    setSelectedTaskGroups((prev) =>
      willCheck ? [...prev, uuid] : prev.filter((id) => id !== uuid)
    );

    try {
      await axios.post("/api/orders/steps/toggle", {
        orderId: values.id,
        step: { uuid, label },
        checked: willCheck,
      });

      // Keep local Steps mirror in sync for UI
      setValues((v) => {
        const curr = Array.isArray(v.Steps) ? v.Steps : [];
        if (willCheck) {
          if (
            !curr.some(
              (s) =>
                (s?.uuid || s?.Task_group_uuid) === uuid ||
                norm(s?.label) === norm(label)
            )
          ) {
            return { ...v, Steps: [...curr, { uuid, label }] };
          }
          return v;
        }
        return {
          ...v,
          Steps: curr.filter(
            (s) =>
              (s?.uuid || s?.Task_group_uuid) !== uuid &&
              norm(s?.label || s?.Task_group_name || s?.Task_group) !==
                norm(label)
          ),
        };
      });
    } catch (err) {
      // Revert on failure
      setSelectedTaskGroups((prev) =>
        willCheck ? prev.filter((id) => id !== uuid) : [...prev, uuid]
      );
      console.error("toggleStep error:", err);
      toast.error("Failed to update step. Please try again.");
    } finally {
      setBusyStep((b) => ({ ...b, [uuid]: false }));
    }
  };

  // Writes to the canonical `stage` enum via the same endpoint the "Team
  // pending tasks" home widget's stage column reads (order.stage), rather
  // than the separate free-text Status[].Task log below.
  const handleStagePatch = async (stage) => {
    if (!stage || !values?.id || stage === values.stage) return;
    try {
      const res = await axios.patch(`/api/orders/${values.id}/stage`, { stage });
      const updated = res?.data?.result;
      setValues((prev) => ({
        ...prev,
        stage: updated?.stage || stage,
      }));
      onOrderPatched(values?.Order_uuid || values?.id, {
        stage: updated?.stage || stage,
        stageHistory: updated?.stageHistory,
      });
      toast.success("Stage updated.");
    } catch (error) {
      const msg = error?.response?.data?.message || "Unable to update stage.";
      toast.error(msg);
    }
  };

  const canSubmit = useMemo(() => Boolean(values.Task), [values.Task]);

  const handleSaveChanges = async (e) => {
    e.preventDefault();
    if (!canSubmit || saving) return;

    setSaving(true);
    const today = toYmd(new Date());

    try {
      const payload = {
        orderId: values.id,
        newStatus: {
          Task: values.Task,
          Delivery_Date: values.Delivery_Date || today,
          CreatedAt: new Date().toISOString(),
        },
      };

      const res = await axios.post("/api/orders/addStatus", payload);
      const success = Boolean(res?.data?.success);

      if (!success) {
        toast.error("Update failed.");
        setSaving(false);
        return;
      }

      const updatedOrder =
        res.data?.result ||
        res.data?.order ||
        res.data?.updated ||
        res.data?.data?.order ||
        null;

      if (updatedOrder) {
        onOrderReplaced(updatedOrder);
      } else {
        const currentMax =
          Number(order?.highestStatusTask?.Status_number) ||
          Math.max(
            0,
            ...(Array.isArray(values.Status)
              ? values.Status.map((s) => Number(s?.Status_number) || 0)
              : [0])
          );

        const newStatus = {
          ...payload.newStatus,
          Status_number: currentMax + 1,
        };

        const nextStatusArr = [...(values.Status || []), newStatus];
        const orderKey = values.Order_uuid || values.id || order._id;

        onOrderPatched(orderKey, {
          Status: nextStatusArr,
          highestStatusTask: newStatus,
        });
      }

      // Update local UI
      setValues((v) => {
        const currentMaxLocal =
          Math.max(
            0,
            ...(Array.isArray(v.Status)
              ? v.Status.map((s) => Number(s?.Status_number) || 0)
              : [0])
          ) + 1;

        const newStatusLocal = {
          ...payload.newStatus,
          Status_number: currentMaxLocal,
        };

        return {
          ...v,
          Status: [...(v.Status || []), newStatusLocal],
        };
      });

      toast.success("Order updated successfully.");

      // ✅ AUTO-OPEN UpdateDelivery when task becomes Delivered (case-insensitive)
      if (norm(values.Task) === "delivered") {
        setShowUpdateDelivery(true);
        return; // keep modal open
      }

      onClose?.();
    } catch (err) {
      console.error("Error updating order:", err);
      toast.error("Error updating order.");
    } finally {
      setSaving(false);
    }
  };

  /* ---------------- Invoice modal controls ---------------- */
  const openInvoice = () => setShowInvoice(true);
  const closeInvoice = () => setShowInvoice(false);

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center overflow-auto">
      {/* Modal container: bounded height + internal scroll */}
      <div className="bg-white w-full max-w-3xl rounded-xl shadow-xl relative max-h-[90vh] overflow-hidden">
        {/* ✅ Top-right Close button */}
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="absolute top-3 right-3 z-20 inline-flex h-9 w-9 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-600 hover:text-red-600 hover:bg-red-50 shadow-sm"
        >
          <span className="text-lg leading-none">×</span>
        </button>

        {/* Sticky Header */}
        <div className="sticky top-0 z-10 bg-white rounded-t-xl pt-6 px-6 pb-3 border-b">
          <OrderHeader values={values} notes={notes} />

          {itemRemarks.length > 0 && (
            <div className="mt-3">
              <ul className="text-sm text-gray-700 list-disc pl-5 space-y-1">
                {itemRemarks.map((r, i) => (
                  <li key={i}>
                    <span className="font-medium">{r.itemName}:</span> {r.remark}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Scrollable Body */}
        <div className="overflow-y-auto px-6 pb-6 pt-4 max-h-[calc(90vh-140px)]">
          {order?.website && <div className="mb-4"><WebsiteOrderInfo website={order.website} /></div>}
          <StatusTable status={values.Status} />

          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Current Stage</label>
              <select
                value={values?.stage || ""}
                onChange={(event) => handleStagePatch(event.target.value)}
                className="w-full rounded-lg border border-gray-300 px-3 py-2"
              >
                <option value="">Select Stage</option>
                {ORDER_STAGES.map((stage) => (
                  <option key={stage} value={stage}>{STAGE_LABELS[stage] || stage}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Assigned To</label>
              <select
                defaultValue=""
                onChange={handleReassign}
                disabled={assigning}
                className="w-full rounded-lg border border-gray-300 px-3 py-2"
              >
                <option value="">
                  {assigning ? "Updating…" : `Currently: ${currentAssignee} (tap to change)`}
                </option>
                {users.map((user) => (
                  <option key={user._id} value={user._id}>{user.User_name}</option>
                ))}
                <option value="Customer">Waiting on Customer</option>
              </select>
            </div>

            {(values.workflowSteps || []).length > 0 && (
              <div className="rounded-lg border border-violet-200 bg-violet-50 p-3">
                <p className="text-sm font-semibold text-violet-800 mb-2">Workflow Steps</p>
                <ul className="space-y-2">
                  {values.workflowSteps.map((step) => {
                    const isActive = step.status === "active";
                    const isDone = step.status === "done";
                    const busy = !!busyWorkflowStep[step.stepId];
                    return (
                      <li key={step.stepId} className={`flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-xs ${isDone ? "bg-green-100 text-green-700" : isActive ? "bg-violet-100 text-violet-800 font-semibold" : "text-slate-500"}`}>
                        <span className="flex items-center gap-1.5">
                          <span>{isDone ? "✓" : isActive ? "▶" : "○"}</span>
                          <span>{step.label}</span>
                          {step.assignedTo && <span className="text-slate-400">→ {step.assignedTo}</span>}
                          {step.vendorName && <span className="text-slate-400">→ {step.vendorName}</span>}
                          {step.stage && <span className="opacity-60 ml-1">({step.stage})</span>}
                        </span>
                        {isActive && (
                          <button
                            onClick={() => markWorkflowStepDone(step.stepId)}
                            disabled={busy}
                            className="shrink-0 text-xs bg-violet-600 text-white px-2 py-0.5 rounded hover:bg-violet-700 disabled:opacity-50"
                          >
                            {busy ? "…" : "Done"}
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {(values.workRows || []).length > 0 && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
                <p className="text-sm font-semibold text-amber-800 mb-2">Materials</p>
                <ul className="space-y-2">
                  {values.workRows.map((row) => {
                    const remaining = Number(row.requiredQty || 0) - Number(row.consumedQty || 0);
                    const isDone = row.status === "done" || remaining <= 0;
                    const busy = !!busyWorkRow[row.workRowId];
                    return (
                      <li key={row.workRowId} className={`flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-xs ${isDone ? "bg-green-100 text-green-700" : "text-slate-600"}`}>
                        <span className="flex items-center gap-1.5">
                          <span>{isDone ? "✓" : "○"}</span>
                          <span>{row.itemName}</span>
                          <span className="text-slate-400">
                            {row.consumedQty || 0}/{row.requiredQty} {row.unit}
                          </span>
                          {row.note && <span className="opacity-60 ml-1">({row.note})</span>}
                        </span>
                        {!isDone && (
                          <button
                            onClick={() => markWorkRowConsumed(row)}
                            disabled={busy}
                            className="shrink-0 text-xs bg-amber-600 text-white px-2 py-0.5 rounded hover:bg-amber-700 disabled:opacity-50"
                          >
                            {busy ? "…" : "Consumed"}
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-sm font-medium text-slate-700 mb-2">Linked Tasks</p>
              <ul className="space-y-1 text-xs text-slate-600">
                {(values?.Steps || []).length ? (
                  (values?.Steps || []).map((step, index) => (
                    <li key={step?.uuid || index}>
                      • {step?.label || step?.Task_group_name || step?.Task_group || `Task ${index + 1}`}
                    </li>
                  ))
                ) : (
                  <li>No linked tasks yet.</li>
                )}
              </ul>
            </div>
          </div>

          <div className="mt-4 rounded-lg border border-slate-200 bg-white p-3">
            <p className="text-sm font-medium text-slate-700 mb-2">Stage Timeline</p>
            <div className="max-h-32 overflow-y-auto space-y-2">
              {(values?.Status || []).length ? (
                [...(values?.Status || [])].reverse().map((entry, index) => (
                  <div key={`${entry?.Task || "stage"}-${index}`} className="text-xs text-slate-600 border-l-2 border-indigo-200 pl-2">
                    <p className="font-medium text-slate-700">{entry?.Task || "Unknown"}</p>
                    <p>{entry?.CreatedAt ? new Date(entry.CreatedAt).toLocaleString() : "No date"}</p>
                  </div>
                ))
              ) : (
                <p className="text-xs text-slate-500">No timeline available.</p>
              )}
            </div>
          </div>

          <form onSubmit={handleSaveChanges} className="space-y-4 mt-4">
            <div>
              <label className="block font-medium text-gray-700 mb-1">
                Update Job Status
              </label>
              <select
                className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-[#25d366]"
                value={values.Task}
                onChange={(e) => handleChangeTask(e.target.value)}
              >
                <option value="">Select Task</option>
                {taskOptions.map((option, i) => (
                  <option key={i} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center space-x-2">
              <input
                type="checkbox"
                id="advanceCheckbox"
                checked={isAdvanceChecked}
                onChange={handleAdvanceCheckboxChange}
                className="h-4 w-4 text-[#25d366] focus:ring-[#25d366] border-gray-300 rounded"
              />
              <label htmlFor="advanceCheckbox" className="text-gray-700">
                Update Date
              </label>
            </div>

            {isAdvanceChecked && (
              <div>
                <label className="block font-medium text-gray-700 mb-1">
                  Delivery Date
                </label>
                <input
                  type="date"
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-[#25d366]"
                  value={values.Delivery_Date}
                  onChange={(e) =>
                    setValues((v) => ({ ...v, Delivery_Date: e.target.value }))
                  }
                />
              </div>
            )}

            <div>
              <label className="block mb-1 font-medium">Steps</label>
              <div className="flex flex-wrap gap-2">
                {taskGroups
                  .filter((tg) => Number(tg.Id) === 1)
                  .map((tg) => {
                    const name =
                      tg.Task_group_name || tg.Task_group || "Unnamed Group";
                    const uuid = tg.Task_group_uuid;
                    const checked = selectedTaskGroups.includes(uuid);
                    const loading = !!busyStep[uuid];

                    return (
                      <label
                        key={uuid}
                        className={`flex items-center gap-2 border px-2 py-1 rounded-md shadow-sm ${
                          loading ? "opacity-60 cursor-not-allowed" : ""
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => !loading && toggleStep(tg)}
                          className="accent-[#25D366]"
                          disabled={loading}
                        />
                        <span>{name}</span>
                      </label>
                    );
                  })}
              </div>
              <p className="text-xs text-gray-500 mt-1">
                Already-saved steps are preselected. Checking/unchecking writes
                to the database immediately.
              </p>
            </div>

            <div className="flex gap-2">
              <button
                type="submit"
                disabled={!canSubmit || saving}
                className={`flex-1 text-white font-medium py-2 rounded-lg transition ${
                  canSubmit && !saving
                    ? "bg-[#25d366] hover:bg-[#128c7e]"
                    : "bg-gray-300 cursor-not-allowed"
                }`}
              >
                {saving ? "Updating..." : "Update Status"}
              </button>

              {/* ✅ UpdateDelivery button (disabled if enquiry) */}
              <button
                type="button"
                onClick={() => setShowUpdateDelivery(true)}
                disabled={isEnquiry}
                className={`flex-1 font-medium py-2 rounded-lg transition border ${
                  isEnquiry
                    ? "border-gray-200 text-gray-400 bg-gray-50 cursor-not-allowed"
                    : "border-blue-300 text-blue-700 hover:bg-blue-50"
                }`}
                title={isEnquiry ? "Update Delivery is disabled for enquiries" : "Update Delivery"}
              >
                Update Billing
              </button>

              <button
                type="button"
                onClick={openInvoice}
                className="flex-1 border border-gray-300 hover:border-[#25d366] text-gray-700 hover:text-[#128c7e] font-medium py-2 rounded-lg transition"
              >
                Preview Invoice
              </button>
            </div>
          </form>
        </div>

        {/* Invoice Modal — it renders the preview itself and owns
            download / print / WhatsApp, so it takes the invoice data as props. */}
        <InvoiceModal
          open={showInvoice}
          onClose={closeInvoice}
          orderNumber={values.Order_Number}
          partyName={values.Customer_name}
          items={values.Items}
          extraCharges={Array.isArray(order?.extraCharges) ? order.extraCharges : []}
          customerMobile={order?.Mobile_number || order?.customerMobile || ""}
        />

        {/* ✅ UpdateDelivery Modal */}
        {showUpdateDelivery && (
          <UpdateDelivery
            order={order}
            onClose={() => setShowUpdateDelivery(false)}
            onOrderPatched={onOrderPatched}
          />
        )}
      </div>
    </div>
  );
}
