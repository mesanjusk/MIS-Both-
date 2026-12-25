import toast from 'react-hot-toast';
import CustomerAccountDialog from '../Components/dashboard/CustomerAccountDialog';
import PersonAddAlt1RoundedIcon from '@mui/icons-material/PersonAddAlt1Rounded';
import { useState, useEffect, useMemo, useCallback } from "react";
import { fetchDeliveredOrders } from "../services/orderService";
import { fetchCustomers } from "../services/customerService";
import axios from "../apiClient.js";
import ExportGuard from "../Components/ExportGuard";
import jsPDF from "jspdf";
import "jspdf-autotable";
import * as XLSX from "xlsx";

import UpdateDelivery from "../Pages/updateDelivery";
import OrderUpdate from "../Pages/OrderUpdate";
import AssignVendorDialog from "../Components/AssignVendorDialog";
import { buildPoIndex, collectVendorLinks, poTotal, summarizeMapping } from "../utils/vendorMapping";
import { FEATURE_TOGGLE_KEYS } from "../constants/featureToggles";
import { usePageToggles } from "../hooks/usePageToggles";

import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Checkbox,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControl,
  FormControlLabel,
  IconButton,
  InputAdornment,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";

import SearchIcon from "@mui/icons-material/Search";
import PictureAsPdfIcon from "@mui/icons-material/PictureAsPdf";
import GridOnIcon from "@mui/icons-material/GridOn";
import CloseIcon from "@mui/icons-material/Close";
import LocalShippingIcon from "@mui/icons-material/LocalShipping";
import StorefrontIcon from "@mui/icons-material/Storefront";
import EditIcon from "@mui/icons-material/Edit";
import ReceiptIcon from "@mui/icons-material/Receipt";
import EventIcon from "@mui/icons-material/Event";
import AddIcon from "@mui/icons-material/Add";
import DeleteIcon from "@mui/icons-material/Delete";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import LinkIcon from "@mui/icons-material/Link";
import LinkOffIcon from "@mui/icons-material/LinkOff";

const fmtDate = (d) => {
  if (!d) return "—";
  const date = new Date(d);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

const isoDate = (d) => {
  if (!d) return "";
  const date = new Date(d);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
};

const money = (v) => `₹${Number(v || 0).toLocaleString("en-IN")}`;

const todayISO = new Date().toISOString().slice(0, 10);

export default function AllDelivery() {
  const { isApiDisabled, togglesLoaded } = usePageToggles();
  const ledgerBackfillEnabled = togglesLoaded && !isApiDisabled(FEATURE_TOGGLE_KEYS.PURCHASE_ORDER_POSTING_BACKFILL);
  const [orders, setOrders] = useState([]);
  const [customers, setCustomers] = useState({});
  const [loading, setLoading] = useState(true);
  const [searchOrder, setSearchOrder] = useState("");
  const [filter, setFilter] = useState("");
  const [selectedDate, setSelectedDate] = useState(todayISO);

  const [editOpen, setEditOpen] = useState(false);
  const [orderUpdateOpen, setOrderUpdateOpen] = useState(false);
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [customerOrder, setCustomerOrder] = useState(null);

  // Delivery bulk selection state
  const [selectedOrders, setSelectedOrders] = useState(new Set());
  const [bulkDate, setBulkDate] = useState(todayISO);
  const [bulkUpdating, setBulkUpdating] = useState(false);

  // Sidebar date picker
  const [sidebarDateInput, setSidebarDateInput] = useState("");

  // Toggle to show only orders with empty/no-value Items
  const [showEmptyItems, setShowEmptyItems] = useState(false);

  // Toggle to show only orders with amount exactly ₹99
  const [showOnly99, setShowOnly99] = useState(false);

  // Purchase Orders state
  const [purchaseOrders, setPurchaseOrders] = useState([]);
  const [loadingPOs, setLoadingPOs] = useState(false);
  const [showAutoOnly, setShowAutoOnly] = useState(false);
  const [editPO, setEditPO] = useState(null);
  const [editPOOpen, setEditPOOpen] = useState(false);

  // PO bulk selection state
  const [selectedPOKeys, setSelectedPOKeys] = useState(new Set());
  const [poBulkDate, setPoBulkDate] = useState(todayISO);
  const [poBulkUpdating, setPoBulkUpdating] = useState(false);

  // PO extra charges (for edit dialog)
  const [editPOExtraCharges, setEditPOExtraCharges] = useState([]);

  // Remark opened from the narrow cell — the full text lives in a dialog
  const [remarkOrder, setRemarkOrder] = useState(null);

  // Vendor mapping: every order needs a cost side, not just a customer bill
  const [assignVendorOrder, setAssignVendorOrder] = useState(null);
  const [showUnmappedOnly, setShowUnmappedOnly] = useState(false);
  const [linkPO, setLinkPO] = useState(null);          // PO being linked to an order
  const [linkOrderUuid, setLinkOrderUuid] = useState("");
  const [linkingPO, setLinkingPO] = useState(false);

  const hasBillableAmount = useCallback(
    (items) => Array.isArray(items) && items.some((it) => Number(it?.Amount) > 0),
    []
  );

  useEffect(() => {
    let isMounted = true;
    (async () => {
      setLoading(true);
      try {
        const [ordersResult, customersResult] = await Promise.allSettled([
          fetchDeliveredOrders(),
          fetchCustomers(),
        ]);
        if (!isMounted) return;

        const ordersRes = ordersResult.status === "fulfilled" ? ordersResult.value : null;
        const customersRes = customersResult.status === "fulfilled" ? customersResult.value : null;

        const orderRows = ordersRes?.data?.success ? (ordersRes.data.result ?? []) : [];
        const custRows = customersRes?.data?.success ? (customersRes.data.result ?? []) : [];

        const customerMap = Array.isArray(custRows)
          ? custRows.reduce((acc, c) => {
              if (c.Customer_uuid && c.Customer_name) acc[c.Customer_uuid] = c.Customer_name;
              return acc;
            }, {})
          : {};

        setCustomers(customerMap);
        setOrders(Array.isArray(orderRows) ? orderRows : []);
      } catch (err) {
        console.error("Error fetching data:", err?.message || err);
        setCustomers({});
        setOrders([]);
      } finally {
        if (isMounted) setLoading(false);
      }
    })();
    return () => { isMounted = false; };
  }, []);

  // Fetch all Purchase Orders once on mount
  useEffect(() => {
    let isMounted = true;
    (async () => {
      setLoadingPOs(true);
      try {
        const res = await axios.get("/api/purchaseorder/list");
        if (isMounted) setPurchaseOrders(res.data?.result ?? []);
      } catch (err) {
        console.error("PO fetch error:", err?.message || err);
        if (isMounted) setPurchaseOrders([]);
      } finally {
        if (isMounted) setLoadingPOs(false);
      }
    })();
    return () => { isMounted = false; };
  }, []);

  const refreshPurchaseOrders = useCallback(async () => {
    try {
      const res = await axios.get("/api/purchaseorder/list");
      setPurchaseOrders(res.data?.result ?? []);
    } catch (err) {
      console.error("PO refresh error:", err?.message || err);
    }
  }, []);

  // Every PO that was raised for an order, keyed by that order
  const poIndex = useMemo(() => buildPoIndex(purchaseOrders), [purchaseOrders]);

  // POs filtered by toggle and by the sidebar's selected date (uses poDate, falls back to createdAt)
  const filteredPOs = useMemo(() => {
    let pos = purchaseOrders;
    if (showAutoOnly) {
      pos = pos.filter(
        (po) => Array.isArray(po.Items) && po.Items.length > 0 &&
                po.Items.every((it) => Number(it.rate ?? it.Rate ?? 0) === 1)
      );
    }
    if (selectedDate) {
      pos = pos.filter((po) => isoDate(po.poDate || po.createdAt) === selectedDate);
    }
    return pos;
  }, [purchaseOrders, showAutoOnly, selectedDate]);

  const getHighestStatus = (statusArr) => {
    const list = Array.isArray(statusArr) ? statusArr : [];
    if (!list.length) return {};
    return list.reduce((prev, curr) =>
      Number(curr?.Status_number || 0) > Number(prev?.Status_number || 0) ? curr : prev
    , list[0]);
  };

  const upsertOrderPatch = useCallback((orderId, patch) => {
    if (!orderId || !patch) return;
    if (patch.Items && hasBillableAmount(patch.Items)) {
      setOrders((prev) => prev.filter((o) => (o.Order_uuid || o._id) !== orderId));
      if (selectedOrder && (selectedOrder.Order_uuid || selectedOrder._id) === orderId) {
        setEditOpen(false);
        setOrderUpdateOpen(false);
      }
      return;
    }
    setOrders((prev) =>
      prev.map((o) => (o.Order_uuid || o._id) === orderId ? { ...o, ...patch } : o)
    );
    if (selectedOrder && (selectedOrder.Order_uuid || selectedOrder._id) === orderId) {
      setSelectedOrder((s) => (s ? { ...s, ...patch } : s));
    }
  }, [hasBillableAmount, selectedOrder]);

  const upsertOrderReplace = useCallback((nextOrder) => {
    if (!nextOrder) return;
    const key = nextOrder.Order_uuid || nextOrder._id;
    if (hasBillableAmount(nextOrder.Items)) {
      setOrders((prev) => prev.filter((o) => (o.Order_uuid || o._id) !== key));
      if (selectedOrder && (selectedOrder.Order_uuid || selectedOrder._id) === key) {
        setEditOpen(false);
        setOrderUpdateOpen(false);
      }
      return;
    }
    setOrders((prev) => {
      const idx = prev.findIndex((o) => (o.Order_uuid || o._id) === key);
      if (idx === -1) return [nextOrder, ...prev];
      const copy = prev.slice();
      copy[idx] = { ...prev[idx], ...nextOrder };
      return copy;
    });
    if (selectedOrder && (selectedOrder.Order_uuid || selectedOrder._id) === key) {
      setSelectedOrder((s) => (s ? { ...s, ...nextOrder } : s));
    }
  }, [hasBillableAmount, selectedOrder]);

  // Older POs were created without a ledger posting (it only happened on the
  // first edit), so their vendors never saw the bill. This posts the missing
  // ones and refreshes the vendor ledger rows.
  const [syncingLedger, setSyncingLedger] = useState(false);
  const handleSyncVendorLedger = useCallback(async () => {
    if (!window.confirm("Post the missing vendor bills for purchase orders that never reached the ledger?")) return;
    setSyncingLedger(true);
    try {
      const res = await axios.post("/api/purchaseorder/backfill-postings");
      const r = res.data?.result;
      if (res.data?.success) {
        toast.success(
          r?.posted
            ? `Posted ${r.posted} missing vendor bill${r.posted > 1 ? "s" : ""}`
            : "Every purchase order was already posted"
        );
      } else {
        toast.error(res.data?.message || "Could not sync the vendor ledger");
      }
    } catch (err) {
      console.error("Ledger sync error:", err);
      toast.error("Could not sync the vendor ledger");
    } finally {
      setSyncingLedger(false);
    }
  }, []);

  // Map a stray purchase order onto the customer order it paid for
  const handleLinkPO = useCallback(async () => {
    if (!linkPO || !linkOrderUuid) return;
    setLinkingPO(true);
    try {
      const id = linkPO.PO_uuid || linkPO._id;
      const res = await axios.put(`/api/purchaseorder/${id}`, { Order_uuid: linkOrderUuid });
      if (res.data?.success) {
        setPurchaseOrders((prev) =>
          prev.map((po) => ((po.PO_uuid || po._id) === id ? { ...po, Order_uuid: linkOrderUuid } : po))
        );
        toast.success("Purchase order linked to the customer order");
        setLinkPO(null);
        setLinkOrderUuid("");
      } else {
        toast.error(res.data?.message || "Could not link the purchase order");
      }
    } catch (err) {
      console.error("Link PO error:", err);
      toast.error("Could not link the purchase order");
    } finally {
      setLinkingPO(false);
    }
  }, [linkPO, linkOrderUuid]);

  // Enrich orders with computed fields
  const enriched = useMemo(() =>
    orders.map((o) => ({
      ...o,
      highestStatusTask: getHighestStatus(o.Status),
      Customer_name: customers[o.Customer_uuid] || "Unknown",
      orderDate: isoDate(o.createdAt),
      totalAmount: Array.isArray(o.Items)
        ? o.Items.reduce((s, it) => s + Number(it?.Amount || 0), 0)
        : 0,
    })),
  [orders, customers]);

  // All unique dates from orders, newest first
  const availableDates = useMemo(() => {
    const set = new Set(enriched.map((o) => o.orderDate).filter(Boolean));
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [enriched]);

  // Search + status filter
  const filteredOrders = useMemo(() => {
    const q = searchOrder.toLowerCase();
    const f = filter.toLowerCase().trim();
    return enriched.filter((o) => {
      const matchName = (o.Customer_name || "").toLowerCase().includes(q);
      const matchFilter = f ? (o.highestStatusTask?.Task || "").toLowerCase().trim() === f : true;
      return matchName && matchFilter;
    });
  }, [enriched, searchOrder, filter]);

  // Date-filtered orders (for main content)
  const dateOrders = useMemo(() => {
    if (!selectedDate) return filteredOrders;
    return filteredOrders.filter((o) => o.orderDate === selectedDate);
  }, [filteredOrders, selectedDate]);

  // Vendor mapping for the day: which orders have a cost side and which don't
  const mapping = useMemo(
    () => summarizeMapping(dateOrders, poIndex),
    [dateOrders, poIndex]
  );

  // Per-order vendor links, so the table and the exports read the same thing
  const vendorLinksByOrder = useMemo(() => {
    const map = new Map();
    for (const o of dateOrders) map.set(o.Order_uuid || o._id, collectVendorLinks(o, poIndex));
    return map;
  }, [dateOrders, poIndex]);

  const vendorLinksFor = useCallback(
    (o) => vendorLinksByOrder.get(o.Order_uuid || o._id) || { links: [], vendorCost: 0, vendorNames: [], mapped: false },
    [vendorLinksByOrder]
  );

  // Orders shown in the Deliveries to Customers table (respects showEmptyItems + showOnly99 + unmapped toggles)
  const deliveryTableOrders = useMemo(() => {
    let rows = dateOrders;
    if (showEmptyItems) rows = rows.filter((o) => !hasBillableAmount(o.Items));
    if (showOnly99) rows = rows.filter((o) => o.totalAmount === 99);
    if (showUnmappedOnly) rows = rows.filter((o) => !vendorLinksFor(o).mapped);
    return rows;
  }, [dateOrders, showEmptyItems, showOnly99, showUnmappedOnly, hasBillableAmount, vendorLinksFor]);

  // Count of orders with amount exactly ₹99 (from all date-filtered orders)
  const ninety9Count = useMemo(
    () => dateOrders.filter((o) => o.totalAmount === 99).length,
    [dateOrders]
  );

  // Count of orders with no billable items (pending/near-empty)
  const emptyItemsCount = useMemo(
    () => dateOrders.filter((o) => !hasBillableAmount(o.Items)).length,
    [dateOrders, hasBillableAmount]
  );

  // Summary stats
  const stats = useMemo(() => {
    const deliveryValue = dateOrders.reduce((s, o) => s + o.totalAmount, 0);
    // Cost of the POs listed beside the deliveries, whichever order they belong to
    const vendorCost = filteredPOs.reduce((s, po) => s + poTotal(po), 0);
    return {
      orderCount: dateOrders.length,
      deliveryValue,
      vendorCost,
      net: deliveryValue - vendorCost,
    };
  }, [dateOrders, filteredPOs]);

  // Counts per date for sidebar
  const dateCountMap = useMemo(() => {
    const map = {};
    filteredOrders.forEach((o) => {
      if (o.orderDate) map[o.orderDate] = (map[o.orderDate] || 0) + 1;
    });
    return map;
  }, [filteredOrders]);

  const getFirstRemark = (o) =>
    Array.isArray(o?.Items) && o.Items.length ? String(o.Items[0]?.Remark || "") : (o?.orderNote || "");

  // Delivery bulk selection handlers
  const allCurrentIds = useMemo(() => deliveryTableOrders.map((o) => o._id || o.Order_uuid), [deliveryTableOrders]);
  const allSelected = allCurrentIds.length > 0 && allCurrentIds.every((id) => selectedOrders.has(id));
  const someSelected = selectedOrders.size > 0;

  const handleSelectAll = useCallback((e) => {
    if (e.target.checked) {
      setSelectedOrders(new Set(allCurrentIds));
    } else {
      setSelectedOrders(new Set());
    }
  }, [allCurrentIds]);

  const handleSelectOrder = useCallback((id) => {
    setSelectedOrders((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleBulkDateUpdate = useCallback(async () => {
    if (!bulkDate || selectedOrders.size === 0) return;
    setBulkUpdating(true);
    let successCount = 0;
    let failCount = 0;
    const selectedList = deliveryTableOrders.filter((o) => selectedOrders.has(o._id || o.Order_uuid));
    const updatedIds = new Set();
    await Promise.all(
      selectedList.map(async (o) => {
        const id = o._id || o.Order_uuid;
        try {
          await axios.put(`/api/orders/updateOrder/${id}`, { createdAt: bulkDate });
          updatedIds.add(id);
          successCount++;
        } catch {
          failCount++;
        }
      })
    );
    if (updatedIds.size > 0) {
      setOrders((prev) =>
        prev.map((o) => {
          const id = o._id || o.Order_uuid;
          if (!updatedIds.has(id)) return o;
          return { ...o, createdAt: new Date(bulkDate).toISOString() };
        })
      );
    }
    setBulkUpdating(false);
    setSelectedOrders(new Set());
    if (successCount) toast.success(`Updated ${successCount} order(s)`);
    if (failCount) toast.error(`Failed for ${failCount} order(s)`);
  }, [bulkDate, selectedOrders, deliveryTableOrders]);

  // PO bulk selection helpers
  const allPOKeys = useMemo(() => filteredPOs.map((po) => po.PO_uuid || po._id), [filteredPOs]);
  const allPOSelected = allPOKeys.length > 0 && allPOKeys.every((k) => selectedPOKeys.has(k));
  const somePOSelected = selectedPOKeys.size > 0;

  const handlePOSelectAll = useCallback((e) => {
    if (e.target.checked) setSelectedPOKeys(new Set(allPOKeys));
    else setSelectedPOKeys(new Set());
  }, [allPOKeys]);

  const handlePOSelect = useCallback((key) => {
    setSelectedPOKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const handlePOBulkDateUpdate = useCallback(async () => {
    if (!poBulkDate || selectedPOKeys.size === 0) return;
    setPoBulkUpdating(true);
    let successCount = 0;
    let failCount = 0;
    const updatedKeys = new Set();
    await Promise.all(
      Array.from(selectedPOKeys).map(async (id) => {
        try {
          await axios.put(`/api/purchaseorder/${id}`, { poDate: poBulkDate });
          updatedKeys.add(id);
          successCount++;
        } catch {
          failCount++;
        }
      })
    );
    if (updatedKeys.size > 0) {
      setPurchaseOrders((prev) =>
        prev.map((po) => {
          const id = po.PO_uuid || po._id;
          return updatedKeys.has(id) ? { ...po, poDate: new Date(poBulkDate).toISOString() } : po;
        })
      );
    }
    setPoBulkUpdating(false);
    setSelectedPOKeys(new Set());
    if (successCount) toast.success(`Updated ${successCount} PO(s)`);
    if (failCount) toast.error(`Failed for ${failCount} PO(s)`);
  }, [poBulkDate, selectedPOKeys]);

  // PO edit handlers
  const handleEditPOClick = (po) => {
    setEditPO({ ...po });
    setEditPOExtraCharges(Array.isArray(po.extraCharges) ? [...po.extraCharges] : []);
    setEditPOOpen(true);
  };

  const handleSavePO = useCallback(async () => {
    if (!editPO) return;
    try {
      const id = editPO.PO_uuid || editPO._id;
      const validCharges = editPOExtraCharges.filter((c) => c.label?.trim() && Number(c.amount) > 0);
      const res = await axios.put(`/api/purchaseorder/${id}`, {
        Items: editPO.Items,
        notes: editPO.notes,
        status: editPO.status,
        extraCharges: validCharges,
      });
      if (res.data?.success) {
        setPurchaseOrders((prev) =>
          prev.map((p) => (p.PO_uuid === editPO.PO_uuid || p._id === editPO._id) ? res.data.result : p)
        );
        setEditPOOpen(false);
        toast.success(`PO #${editPO.PO_Number} updated`);
      }
    } catch (err) {
      toast.error(err?.response?.data?.message || "PO update failed");
    }
  }, [editPO, editPOExtraCharges]);

  // Add a blank item row to the PO being edited
  const addPOItem = () =>
    setEditPO((p) => ({
      ...p,
      Items: [...(p.Items || []), { itemName: "", qty: 1, unit: "Nos", rate: 0, amount: 0 }],
    }));

  // Extra charge helpers for PO edit
  const addPOExtraCharge = () =>
    setEditPOExtraCharges((prev) => [...prev, { label: "", amount: "" }]);

  const removePOExtraCharge = (idx) =>
    setEditPOExtraCharges((prev) => prev.filter((_, i) => i !== idx));

  const updatePOExtraCharge = (idx, field, value) =>
    setEditPOExtraCharges((prev) =>
      prev.map((c, i) => (i === idx ? { ...c, [field]: value } : c))
    );

  // Sidebar: jump to a typed date
  const handleSidebarDateGo = () => {
    if (sidebarDateInput) setSelectedDate(sidebarDateInput);
  };

  const exportPDF = () => {
    const doc = new jsPDF();
    doc.setFontSize(14);
    doc.text("Delivery Report", 14, 15);
    doc.setFontSize(10);
    doc.text(`Date: ${selectedDate ? fmtDate(selectedDate) : "All Dates"}`, 14, 22);
    doc.text(
      `Vendor mapped: ${mapping.mapped}/${mapping.total}` +
        (mapping.unmapped ? `  ·  ${mapping.unmapped} without a vendor` : ""),
      14,
      27
    );
    doc.autoTable({
      head: [["#", "Customer", "Remark", "Vendor", "Cost", "Amount", "Net", "Date"]],
      body: dateOrders.map((o) => {
        const v = vendorLinksFor(o);
        return [
          o.Order_Number || "",
          o.Customer_name || "",
          getFirstRemark(o) || "",
          v.mapped ? v.vendorNames.join(", ") : "— not mapped —",
          v.mapped ? money(v.vendorCost) : "",
          money(o.totalAmount),
          v.mapped ? money(o.totalAmount - v.vendorCost) : "",
          fmtDate(o.createdAt),
        ];
      }),
      startY: 32,
      styles: { fontSize: 9 },
      headStyles: { fillColor: [34, 139, 34] },
    });
    if (filteredPOs.length) {
      doc.addPage();
      doc.setFontSize(14);
      doc.text("Purchase Orders", 14, 15);
      doc.autoTable({
        head: [["PO #", "Vendor", "Order", "Items", "Total", "Date"]],
        body: filteredPOs.map((po) => {
          const linked = po.Order_uuid ? dateOrders.find((o) => o.Order_uuid === po.Order_uuid) : null;
          return [
            po.PO_Number,
            po.Vendor_name || "",
            linked ? `#${linked.Order_Number}` : (po.Order_uuid ? "linked" : "— unlinked —"),
            Array.isArray(po.Items) ? po.Items.map((it) => it.itemName || it.Item || "").join(", ") : "",
            money(poTotal(po)),
            fmtDate(po.poDate || po.createdAt),
          ];
        }),
        startY: 20,
        styles: { fontSize: 9 },
        headStyles: { fillColor: [200, 50, 50] },
      });
    }
    const datePart = selectedDate || "all";
    doc.save(`delivery_report_${datePart}.pdf`);
  };

  const exportExcel = () => {
    const wb = XLSX.utils.book_new();
    const ws1 = XLSX.utils.json_to_sheet(dateOrders.map((o) => {
      const v = vendorLinksFor(o);
      return {
      "Order #": o.Order_Number || "",
      Customer: o.Customer_name || "",
      Remark: getFirstRemark(o) || "",
      Vendor: v.mapped ? v.vendorNames.join(", ") : "",
      "Vendor Cost": v.vendorCost,
      "Vendor Mapped": v.mapped ? "Yes" : "No",
      Amount: o.totalAmount,
      Net: o.totalAmount - v.vendorCost,
      "Item Count": Array.isArray(o.Items) ? o.Items.length : 0,
      Date: fmtDate(o.createdAt),
      "Delivery Date": o.highestStatusTask?.Delivery_Date ? fmtDate(o.highestStatusTask.Delivery_Date) : "",
      Status: o.highestStatusTask?.Task || "",
      };
    }));
    XLSX.utils.book_append_sheet(wb, ws1, "Deliveries");
    if (filteredPOs.length) {
      const ws2 = XLSX.utils.json_to_sheet(
        filteredPOs.flatMap((po) =>
          Array.isArray(po.Items) && po.Items.length
            ? po.Items.map((it) => ({
                "PO #": po.PO_Number,
                Vendor: po.Vendor_name || "",
                "Order #": po.Order_uuid
                  ? (dateOrders.find((o) => o.Order_uuid === po.Order_uuid)?.Order_Number || "linked")
                  : "",
                Item: it.itemName || it.Item || "",
                Qty: it.qty ?? it.Quantity ?? 0,
                Rate: it.rate ?? it.Rate ?? 0,
                Amount: it.amount ?? it.Amount ?? 0,
                Status: po.status || "draft",
                Date: fmtDate(po.poDate || po.createdAt),
                Notes: po.notes || "",
              }))
            : [{
                "PO #": po.PO_Number,
                Vendor: po.Vendor_name || "",
                "Order #": po.Order_uuid
                  ? (dateOrders.find((o) => o.Order_uuid === po.Order_uuid)?.Order_Number || "linked")
                  : "",
                Item: "", Qty: 0, Rate: 0, Amount: 0,
                Status: po.status || "draft",
                Date: fmtDate(po.poDate || po.createdAt),
                Notes: po.notes || "",
              }]
        )
      );
      XLSX.utils.book_append_sheet(wb, ws2, "Purchase Orders");
    }
    const datePart = selectedDate || "all";
    XLSX.writeFile(wb, `delivery_report_${datePart}.xlsx`);
  };

  const orders99 = useMemo(
    () => dateOrders.filter((o) => o.totalAmount === 99),
    [dateOrders]
  );

  const exportPDF99 = () => {
    const doc = new jsPDF();
    doc.setFontSize(14);
    doc.text("₹99 Bills Report", 14, 15);
    doc.setFontSize(10);
    doc.text(`Date: ${selectedDate ? fmtDate(selectedDate) : "All Dates"} · ${orders99.length} bills`, 14, 22);
    doc.autoTable({
      head: [["#", "Customer", "Remark", "Amount", "Date"]],
      body: orders99.map((o) => [
        o.Order_Number || "",
        o.Customer_name || "",
        getFirstRemark(o) || "",
        money(o.totalAmount),
        fmtDate(o.createdAt),
      ]),
      startY: 27,
      styles: { fontSize: 9 },
      headStyles: { fillColor: [255, 152, 0] },
    });
    const datePart = selectedDate || "all";
    doc.save(`99_bills_${datePart}.pdf`);
  };

  const exportExcel99 = () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(orders99.map((o) => ({
      "Order #": o.Order_Number || "",
      Customer: o.Customer_name || "",
      Remark: getFirstRemark(o) || "",
      Amount: o.totalAmount,
      Date: fmtDate(o.createdAt),
      Status: o.highestStatusTask?.Task || "",
    })));
    XLSX.utils.book_append_sheet(wb, ws, "₹99 Bills");
    const datePart = selectedDate || "all";
    XLSX.writeFile(wb, `99_bills_${datePart}.xlsx`);
  };

  const handleEditClick = (order) => {
    const id = order._id || order.Order_id || null;
    if (!id) return toast.error("Invalid order ID.");
    setSelectedOrder({ ...order, _id: id });
    setEditOpen(true);
  };

  const handleOrderUpdateClick = (order) => {
    const id = order._id || order.Order_id || null;
    if (!id) return toast.error("Invalid order ID.");
    setSelectedOrder({ ...order, _id: id });
    setOrderUpdateOpen(true);
  };

  const closeEditModal = () => {
    setEditOpen(false);
    if (!orderUpdateOpen) setSelectedOrder(null);
  };
  const closeOrderUpdateModal = () => setOrderUpdateOpen(false);

  const selectedLabel = selectedDate ? fmtDate(selectedDate) : "All Dates";

  return (
    <>
      <Box sx={{ display: "flex", minHeight: "80vh", gap: 2, p: { xs: 1, md: 2 } }}>

        {/* ── Left sidebar: date list ── */}
        <Paper
          variant="outlined"
          sx={{ width: 210, flexShrink: 0, borderRadius: 3, display: { xs: "none", md: "flex" }, flexDirection: "column", overflow: "hidden", height: "calc(100vh - 80px)", position: "sticky", top: 16 }}
        >
          <Box sx={{ p: 1.5, pb: 1 }}>
            <Typography variant="subtitle2" fontWeight={700}>Deliveries</Typography>
            <Stack direction="row" spacing={0.5} alignItems="center" sx={{ mt: 1 }}>
              <TextField
                type="date"
                size="small"
                value={sidebarDateInput}
                onChange={(e) => setSidebarDateInput(e.target.value)}
                sx={{ flex: 1, "& input": { fontSize: 12, py: 0.6 } }}
                InputLabelProps={{ shrink: true }}
              />
              <Tooltip title="Go to date">
                <IconButton size="small" onClick={handleSidebarDateGo} color="primary">
                  <EventIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            </Stack>
          </Box>
          <Divider />
          <Box sx={{ overflowY: "auto", flex: 1 }}>
            <Box
              onClick={() => setSelectedDate(null)}
              sx={{
                px: 2, py: 1.25, cursor: "pointer",
                bgcolor: selectedDate === null ? "primary.main" : "transparent",
                color: selectedDate === null ? "primary.contrastText" : "text.primary",
                "&:hover": { bgcolor: selectedDate === null ? "primary.dark" : "action.hover" },
              }}
            >
              <Typography variant="body2" fontWeight={700}>All Dates</Typography>
              <Typography variant="caption" sx={{ opacity: 0.75 }}>
                {filteredOrders.length} orders
              </Typography>
            </Box>
            <Divider />
            {loading ? (
              <Box sx={{ display: "flex", justifyContent: "center", py: 3 }}>
                <CircularProgress size={20} />
              </Box>
            ) : availableDates.length === 0 ? (
              <Typography variant="caption" color="text.secondary" sx={{ p: 2, display: "block" }}>
                No dates
              </Typography>
            ) : (
              availableDates.map((date) => (
                <Box key={date}>
                  <Box
                    onClick={() => setSelectedDate(date)}
                    sx={{
                      px: 2, py: 1.25, cursor: "pointer",
                      bgcolor: selectedDate === date ? "primary.main" : "transparent",
                      color: selectedDate === date ? "primary.contrastText" : "text.primary",
                      "&:hover": { bgcolor: selectedDate === date ? "primary.dark" : "action.hover" },
                    }}
                  >
                    <Typography variant="body2" fontWeight={600}>{fmtDate(date)}</Typography>
                    <Typography variant="caption" sx={{ opacity: 0.75 }}>
                      {dateCountMap[date] || 0} orders
                    </Typography>
                  </Box>
                  <Divider />
                </Box>
              ))
            )}
          </Box>
        </Paper>

        {/* ── Right panel ── */}
        <Box sx={{ flex: 1, minWidth: 0 }}>

          {/* Header toolbar */}
          <Stack
            direction={{ xs: "column", sm: "row" }}
            spacing={1}
            alignItems={{ xs: "stretch", sm: "center" }}
            sx={{ mb: 1.5 }}
          >
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="h5" fontWeight={900} noWrap>
                Delivered Orders
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {selectedLabel} · {stats.orderCount} orders
              </Typography>
            </Box>

            <TextField
              size="small"
              placeholder="Search customer"
              value={searchOrder}
              onChange={(e) => setSearchOrder(e.target.value)}
              sx={{ width: { xs: "100%", sm: 180 } }}
              InputProps={{
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchIcon fontSize="small" />
                  </InputAdornment>
                ),
              }}
            />

            <FormControl size="small" sx={{ width: { xs: "100%", sm: 130 } }}>
              <InputLabel>Status</InputLabel>
              <Select value={filter} label="Status" onChange={(e) => setFilter(e.target.value)}>
                <MenuItem value="">All</MenuItem>
                <MenuItem value="delivered">Delivered</MenuItem>
                <MenuItem value="design">Design</MenuItem>
                <MenuItem value="print">Print</MenuItem>
              </Select>
            </FormControl>

            <ExportGuard>
              <Stack direction="row" spacing={1}>
                <Tooltip title="Export as PDF">
                  <Button
                    variant="contained" color="error" size="small"
                    startIcon={<PictureAsPdfIcon />}
                    onClick={exportPDF}
                    sx={{ borderRadius: 2, textTransform: "none", fontWeight: 800 }}
                  >
                    PDF
                  </Button>
                </Tooltip>
                <Tooltip title="Export as Excel">
                  <Button
                    variant="contained" size="small"
                    startIcon={<GridOnIcon />}
                    onClick={exportExcel}
                    sx={{ borderRadius: 2, textTransform: "none", fontWeight: 800 }}
                  >
                    Excel
                  </Button>
                </Tooltip>
              </Stack>
            </ExportGuard>
          </Stack>

          {/* Delivery bulk action bar */}
          {someSelected && (
            <Paper
              variant="outlined"
              sx={{
                mb: 1.5, px: 2, py: 1, borderRadius: 2, borderColor: "primary.main",
                bgcolor: "primary.50",
                display: "flex", alignItems: "center", gap: 2, flexWrap: "wrap",
              }}
            >
              <Typography variant="body2" fontWeight={700} color="primary.main">
                {selectedOrders.size} order{selectedOrders.size > 1 ? "s" : ""} selected
              </Typography>
              <TextField
                type="date"
                size="small"
                label="Set Delivery Date"
                value={bulkDate}
                onChange={(e) => setBulkDate(e.target.value)}
                InputLabelProps={{ shrink: true }}
                sx={{ width: 180 }}
              />
              <Button
                variant="contained"
                size="small"
                onClick={handleBulkDateUpdate}
                disabled={bulkUpdating || !bulkDate}
                sx={{ borderRadius: 2, textTransform: "none", fontWeight: 700 }}
              >
                {bulkUpdating ? "Updating…" : "Update Date"}
              </Button>
              <Button
                variant="outlined"
                size="small"
                onClick={() => setSelectedOrders(new Set())}
                sx={{ borderRadius: 2, textTransform: "none" }}
              >
                Clear
              </Button>
            </Paper>
          )}

          {/* Summary cards */}
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ mb: 2 }}>
            {[
              { label: "Total Orders",    value: stats.orderCount,   color: "text.primary",  fmt: (v) => v },
              { label: "Delivery Value",  value: stats.deliveryValue, color: "success.dark",  fmt: money },
              { label: "Vendor Cost",     value: stats.vendorCost,   color: "error.dark",    fmt: money },
              { label: "Net",             value: stats.net,          color: stats.net >= 0 ? "success.dark" : "error.dark", fmt: money },
              {
                label: "Vendor Mapped",
                value: mapping.total ? `${mapping.mapped}/${mapping.total}` : "—",
                color: mapping.unmapped > 0 ? "warning.dark" : "success.dark",
                fmt: (v) => v,
              },
            ].map(({ label, value, color, fmt }) => (
              <Card key={label} variant="outlined" sx={{ flex: 1, borderRadius: 3 }}>
                <CardContent sx={{ p: 1.25, "&:last-child": { pb: 1.25 } }}>
                  <Typography variant="caption" color="text.secondary">{label}</Typography>
                  <Typography variant="h6" fontWeight={900} color={color}>{fmt(value)}</Typography>
                </CardContent>
              </Card>
            ))}
          </Stack>

          {loading ? (
            <Box sx={{ textAlign: "center", py: 6 }}>
              <CircularProgress />
            </Box>
          ) : dateOrders.length === 0 ? (
            <Typography color="text.secondary" sx={{ py: 4, textAlign: "center" }}>
              No delivered orders found{selectedDate ? ` for ${fmtDate(selectedDate)}` : ""}.
            </Typography>
          ) : (
            <Stack direction={{ xs: "column", lg: "row" }} spacing={2} alignItems="flex-start">
              {/* ── Section 1: Deliveries (IN) ── */}
              <Paper variant="outlined" sx={{ borderRadius: 3, flex: 1, minWidth: 0 }}>
                <Stack
                  direction="row" justifyContent="space-between" alignItems="center"
                  sx={{ px: 2, py: 1.25, borderBottom: "1px solid", borderColor: "divider" }}
                >
                  <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                    <LocalShippingIcon fontSize="small" color="success" />
                    <Typography variant="subtitle2" fontWeight={700} color="success.dark"
                      sx={{ textTransform: "uppercase", letterSpacing: 1 }}>
                      Deliveries to Customers (IN)
                    </Typography>
                    <Tooltip title={showEmptyItems ? "Showing orders with no items — click to show all" : "Show only orders with no items"}>
                      <FormControlLabel
                        control={
                          <Switch
                            size="small"
                            checked={showEmptyItems}
                            onChange={(e) => setShowEmptyItems(e.target.checked)}
                            color="warning"
                          />
                        }
                        label={
                          <Stack direction="row" spacing={0.5} alignItems="center">
                            <Typography variant="caption" color={showEmptyItems ? "warning.dark" : "text.secondary"} fontWeight={600}>
                              Empty Items
                            </Typography>
                            {emptyItemsCount > 0 && (
                              <Chip
                                label={emptyItemsCount}
                                size="small"
                                color="warning"
                                sx={{ height: 18, fontSize: "0.65rem", fontWeight: 700, "& .MuiChip-label": { px: 0.75 } }}
                              />
                            )}
                          </Stack>
                        }
                        sx={{ ml: 0.5, mr: 0 }}
                      />
                    </Tooltip>
                    <Tooltip title={showUnmappedOnly ? "Showing orders with no vendor — click to show all" : "Show only orders with no vendor mapped"}>
                      <FormControlLabel
                        control={
                          <Switch
                            size="small"
                            checked={showUnmappedOnly}
                            onChange={(e) => setShowUnmappedOnly(e.target.checked)}
                            color="warning"
                          />
                        }
                        label={
                          <Stack direction="row" spacing={0.5} alignItems="center">
                            <Typography variant="caption" color={showUnmappedOnly ? "warning.dark" : "text.secondary"} fontWeight={600}>
                              No Vendor
                            </Typography>
                            {mapping.unmapped > 0 && (
                              <Chip
                                label={mapping.unmapped}
                                size="small"
                                color="warning"
                                sx={{ height: 18, fontSize: "0.65rem", fontWeight: 700, "& .MuiChip-label": { px: 0.75 } }}
                              />
                            )}
                          </Stack>
                        }
                        sx={{ ml: 0.5, mr: 0 }}
                      />
                    </Tooltip>
                    <Tooltip title={showOnly99 ? "Showing ₹99 bills only — click to show all" : "Show only ₹99 bills"}>
                      <FormControlLabel
                        control={
                          <Switch
                            size="small"
                            checked={showOnly99}
                            onChange={(e) => setShowOnly99(e.target.checked)}
                            color="error"
                          />
                        }
                        label={
                          <Stack direction="row" spacing={0.5} alignItems="center">
                            <Typography variant="caption" color={showOnly99 ? "error.dark" : "text.secondary"} fontWeight={600}>
                              ₹99 Bills
                            </Typography>
                            {ninety9Count > 0 && (
                              <Chip
                                label={ninety9Count}
                                size="small"
                                color="error"
                                sx={{ height: 18, fontSize: "0.65rem", fontWeight: 700, "& .MuiChip-label": { px: 0.75 } }}
                              />
                            )}
                          </Stack>
                        }
                        sx={{ ml: 0.5, mr: 0 }}
                      />
                    </Tooltip>
                    {showOnly99 && (
                      <ExportGuard>
                        <Stack direction="row" spacing={0.5}>
                          <Tooltip title="Export ₹99 bills as PDF">
                            <Button
                              variant="outlined" color="error" size="small"
                              startIcon={<PictureAsPdfIcon />}
                              onClick={exportPDF99}
                              sx={{ borderRadius: 2, textTransform: "none", fontWeight: 700, py: 0.25, fontSize: "0.7rem" }}
                            >
                              PDF
                            </Button>
                          </Tooltip>
                          <Tooltip title="Export ₹99 bills as Excel">
                            <Button
                              variant="outlined" color="success" size="small"
                              startIcon={<GridOnIcon />}
                              onClick={exportExcel99}
                              sx={{ borderRadius: 2, textTransform: "none", fontWeight: 700, py: 0.25, fontSize: "0.7rem" }}
                            >
                              Excel
                            </Button>
                          </Tooltip>
                        </Stack>
                      </ExportGuard>
                    )}
                  </Stack>
                  <Typography variant="subtitle2" fontWeight={700} color="success.dark">
                    {money(stats.deliveryValue)}
                  </Typography>
                </Stack>

                <TableContainer>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell padding="checkbox">
                          <Checkbox
                            size="small"
                            checked={allSelected}
                            indeterminate={someSelected && !allSelected}
                            onChange={handleSelectAll}
                          />
                        </TableCell>
                        <TableCell sx={{ fontWeight: 700, width: 46, px: 0.75 }}>#</TableCell>
                        <TableCell sx={{ fontWeight: 700, px: 0.75 }}>Customer</TableCell>
                        <TableCell sx={{ fontWeight: 700, width: 90, px: 0.75 }}>Remark</TableCell>
                        <TableCell sx={{ fontWeight: 700, width: 140, px: 0.75 }} title="The vendor account this order's work is mapped to">
                          Vendor
                        </TableCell>
                        <TableCell align="right" sx={{ fontWeight: 700, width: 86, px: 0.75 }}>Amount</TableCell>
                        <TableCell align="center" sx={{ fontWeight: 700, width: 44, px: 0.5 }}>·</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {deliveryTableOrders.map((o) => {
                        const key = o._id || o.Order_uuid || `o-${o.Order_Number}`;
                        const rowId = o._id || o.Order_uuid;
                        const hasItems = hasBillableAmount(o.Items);
                        const vendorLinks = vendorLinksFor(o);
                        const knownCustomer = Boolean(customers[o.Customer_uuid]);
                        return (
                          <TableRow key={key} hover selected={selectedOrders.has(rowId)}>
                            <TableCell padding="checkbox">
                              <Checkbox
                                size="small"
                                checked={selectedOrders.has(rowId)}
                                onChange={() => handleSelectOrder(rowId)}
                              />
                            </TableCell>
                            <TableCell sx={{ px: 0.75 }}>
                              <Typography variant="caption" fontWeight={700}>#{o.Order_Number}</Typography>
                            </TableCell>
                            <TableCell sx={{ px: 0.75 }}>
                              <Stack direction="row" spacing={0.5} alignItems="center">
                                <Tooltip title={o.Customer_name}>
                                  <Button
                                    variant="text" size="small"
                                    color={knownCustomer ? "primary" : "warning"}
                                    onClick={() => handleOrderUpdateClick(o)}
                                    sx={{
                                      p: 0, fontWeight: 700, textTransform: "none", minWidth: 0,
                                      fontSize: "0.78rem", maxWidth: 130,
                                      display: "block", overflow: "hidden",
                                      textOverflow: "ellipsis", whiteSpace: "nowrap",
                                    }}
                                  >
                                    {o.Customer_name}
                                  </Button>
                                </Tooltip>
                                <Tooltip title="Select actual customer account"><IconButton size="small" aria-label="Select actual customer account" onClick={() => setCustomerOrder({orderId: o.Order_uuid || o._id, orderNumber: o.Order_Number, customerName: o.Customer_name})}><PersonAddAlt1RoundedIcon fontSize="small" /></IconButton></Tooltip>
                                {!knownCustomer && (
                                  <Tooltip title="This order is not mapped to a customer account — open it to set the customer">
                                    <Chip
                                      size="small" color="warning" variant="outlined" label="!"
                                      sx={{ height: 16, width: 20, fontSize: "0.62rem", fontWeight: 700, "& .MuiChip-label": { px: 0 } }}
                                    />
                                  </Tooltip>
                                )}
                              </Stack>
                            </TableCell>
                            <TableCell sx={{ px: 0.75 }}>
                              {getFirstRemark(o) ? (
                                <Tooltip title="Click for the full details">
                                  <Typography
                                    variant="caption"
                                    onClick={() => setRemarkOrder(o)}
                                    sx={{
                                      cursor: "pointer",
                                      display: "block",
                                      maxWidth: 90,
                                      overflow: "hidden",
                                      textOverflow: "ellipsis",
                                      whiteSpace: "nowrap",
                                      textDecoration: "underline dotted",
                                    }}
                                  >
                                    {getFirstRemark(o)}
                                  </Typography>
                                </Tooltip>
                              ) : (
                                <Typography variant="caption" color="text.disabled">—</Typography>
                              )}
                            </TableCell>
                            <TableCell sx={{ px: 0.75 }}>
                              {vendorLinks.mapped ? (
                                <Tooltip
                                  title={`${vendorLinks.links
                                    .map((l) => `${l.vendorName} · ${money(l.amount)} (${l.ref})`)
                                    .join(" · ")} — click to add another vendor`}
                                >
                                  <Box sx={{ cursor: "pointer" }} onClick={() => setAssignVendorOrder(o)}>
                                    <Typography
                                      variant="caption"
                                      fontWeight={700}
                                      sx={{
                                        display: "block", maxWidth: 130, overflow: "hidden",
                                        textOverflow: "ellipsis", whiteSpace: "nowrap",
                                      }}
                                    >
                                      {vendorLinks.vendorNames[0]}
                                      {vendorLinks.vendorNames.length > 1 && ` +${vendorLinks.vendorNames.length - 1}`}
                                    </Typography>
                                    <Typography variant="caption" color="error.dark" fontWeight={700}>
                                      {money(vendorLinks.vendorCost)}
                                    </Typography>
                                  </Box>
                                </Tooltip>
                              ) : (
                                <Button
                                  size="small"
                                  variant="outlined"
                                  color="warning"
                                  onClick={() => setAssignVendorOrder(o)}
                                  sx={{ borderRadius: 2, textTransform: "none", fontWeight: 700, py: 0, px: 1, minWidth: 0, fontSize: "0.68rem" }}
                                >
                                  Assign
                                </Button>
                              )}
                            </TableCell>
                            <TableCell align="right" sx={{ px: 0.75 }}>
                              <Typography variant="caption" fontWeight={700} display="block">
                                {o.totalAmount > 0 ? money(o.totalAmount) : "—"}
                              </Typography>
                              {vendorLinks.mapped && o.totalAmount > 0 && (
                                <Typography
                                  variant="caption"
                                  display="block"
                                  sx={{ fontSize: "0.65rem" }}
                                  color={o.totalAmount - vendorLinks.vendorCost >= 0 ? "success.dark" : "error.dark"}
                                >
                                  {money(o.totalAmount - vendorLinks.vendorCost)}
                                </Typography>
                              )}
                            </TableCell>
                            <TableCell align="center" sx={{ px: 0.5 }}>
                              <Tooltip title={hasItems ? "Edit Invoice" : "Create Invoice"}>
                                <IconButton
                                  size="small"
                                  sx={{ p: 0.4 }}
                                  color={hasItems ? "primary" : "success"}
                                  onClick={() => handleEditClick(o)}
                                >
                                  {hasItems ? <EditIcon fontSize="small" /> : <ReceiptIcon fontSize="small" />}
                                </IconButton>
                              </Tooltip>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </TableContainer>
              </Paper>

              {/* ── Section 2: Purchases from Vendors (OUT) — Purchase Orders ── */}
              <Paper variant="outlined" sx={{ borderRadius: 3, borderColor: "error.light", flex: 1, minWidth: 0 }}>
                {/* Header */}
                <Stack
                  direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap"
                  sx={{ px: 2, py: 1.25, borderBottom: "1px solid", borderColor: "divider", gap: 1 }}
                >
                  <Stack direction="row" spacing={1} alignItems="center">
                    <StorefrontIcon fontSize="small" color="error" />
                    <Typography variant="subtitle2" fontWeight={700} color="error.dark"
                      sx={{ textTransform: "uppercase", letterSpacing: 1 }}>
                      Purchases from Vendors (OUT)
                    </Typography>
                  </Stack>
                  <Stack direction="row" spacing={1.5} alignItems="center">
                    <FormControlLabel
                      control={
                        <Switch
                          size="small"
                          checked={showAutoOnly}
                          onChange={(e) => setShowAutoOnly(e.target.checked)}
                          color="error"
                        />
                      }
                      label={
                        <Typography variant="caption" color="text.secondary">
                          Auto PO only
                        </Typography>
                      }
                      sx={{ m: 0 }}
                    />
                    {ledgerBackfillEnabled ? (
                      <Tooltip title="Post vendor bills for purchase orders that never reached the ledger">
                        <span>
                          <Button
                            size="small"
                            variant="text"
                            color="error"
                            disabled={syncingLedger}
                            onClick={handleSyncVendorLedger}
                            sx={{ textTransform: "none", fontSize: "0.68rem", minWidth: 0, px: 0.75 }}
                          >
                            {syncingLedger ? "Syncing…" : "Sync ledger"}
                          </Button>
                        </span>
                      </Tooltip>
                    ) : null}
                    <Typography variant="subtitle2" fontWeight={700} color="error.dark">
                      {money(filteredPOs.reduce((s, po) => s + poTotal(po), 0))}
                    </Typography>
                  </Stack>
                </Stack>

                {/* PO bulk action bar */}
                {somePOSelected && (
                  <Box sx={{ px: 2, py: 1, borderBottom: "1px solid", borderColor: "divider",
                    bgcolor: "error.50", display: "flex", alignItems: "center", gap: 2, flexWrap: "wrap" }}>
                    <Typography variant="body2" fontWeight={700} color="error.dark">
                      {selectedPOKeys.size} PO{selectedPOKeys.size > 1 ? "s" : ""} selected
                    </Typography>
                    <TextField
                      type="date"
                      size="small"
                      label="Set Date"
                      value={poBulkDate}
                      onChange={(e) => setPoBulkDate(e.target.value)}
                      InputLabelProps={{ shrink: true }}
                      sx={{ width: 170 }}
                    />
                    <Button
                      variant="contained" color="error" size="small"
                      onClick={handlePOBulkDateUpdate}
                      disabled={poBulkUpdating || !poBulkDate}
                      sx={{ borderRadius: 2, textTransform: "none", fontWeight: 700 }}
                    >
                      {poBulkUpdating ? "Updating…" : "Update Date"}
                    </Button>
                    <Button
                      variant="outlined" color="error" size="small"
                      onClick={() => setSelectedPOKeys(new Set())}
                      sx={{ borderRadius: 2, textTransform: "none" }}
                    >
                      Clear
                    </Button>
                  </Box>
                )}

                {/* PO table */}
                {loadingPOs ? (
                  <Box sx={{ display: "flex", justifyContent: "center", py: 3 }}>
                    <CircularProgress size={22} />
                  </Box>
                ) : filteredPOs.length === 0 ? (
                  <Box sx={{ p: 3, textAlign: "center" }}>
                    <Typography color="text.secondary">
                      {showAutoOnly
                        ? `No auto-created POs found${selectedDate ? ` for ${fmtDate(selectedDate)}` : ""}.`
                        : `No purchase orders found${selectedDate ? ` for ${fmtDate(selectedDate)}` : ""}.`}
                    </Typography>
                  </Box>
                ) : (
                  <TableContainer>
                    <Table size="small">
                      <TableHead>
                        <TableRow>
                          <TableCell padding="checkbox">
                            <Checkbox
                              size="small"
                              checked={allPOSelected}
                              indeterminate={somePOSelected && !allPOSelected}
                              onChange={handlePOSelectAll}
                            />
                          </TableCell>
                          <TableCell sx={{ fontWeight: 700, width: 46, px: 0.75 }}>PO #</TableCell>
                          <TableCell sx={{ fontWeight: 700, px: 0.75 }}>Vendor</TableCell>
                          <TableCell sx={{ fontWeight: 700, width: 78, px: 0.75 }} title="The customer order this cost belongs to">
                            Order
                          </TableCell>
                          <TableCell sx={{ fontWeight: 700, width: 90, px: 0.75 }}>Items</TableCell>
                          <TableCell sx={{ fontWeight: 700, width: 68, px: 0.75 }}>Date</TableCell>
                          <TableCell align="right" sx={{ fontWeight: 700, width: 80, px: 0.75 }}>Total</TableCell>
                          <TableCell align="center" sx={{ fontWeight: 700, width: 44, px: 0.5 }}>·</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {filteredPOs.map((po) => {
                          const poKey = po.PO_uuid || po._id;
                          const linkedOrder = po.Order_uuid
                            ? dateOrders.find((o) => o.Order_uuid === po.Order_uuid)
                            : null;
                          const itemSummary = Array.isArray(po.Items) && po.Items.length
                            ? po.Items.map((it) =>
                                `${it.itemName || it.Item || "—"}${Number(it.qty || it.Quantity || 0) !== 1 ? ` ×${it.qty || it.Quantity}` : ""}`
                              ).join(", ")
                            : "—";
                          return (
                            <TableRow key={poKey} hover selected={selectedPOKeys.has(poKey)}>
                              <TableCell padding="checkbox">
                                <Checkbox
                                  size="small"
                                  checked={selectedPOKeys.has(poKey)}
                                  onChange={() => handlePOSelect(poKey)}
                                />
                              </TableCell>
                              <TableCell sx={{ px: 0.75 }}>
                                <Typography variant="caption" fontWeight={700}>#{po.PO_Number}</Typography>
                              </TableCell>
                              <TableCell sx={{ px: 0.75 }}>
                                <Tooltip title={po.Vendor_name || ""}>
                                  <Typography
                                    variant="caption"
                                    fontWeight={700}
                                    sx={{
                                      display: "block", maxWidth: 130, overflow: "hidden",
                                      textOverflow: "ellipsis", whiteSpace: "nowrap",
                                    }}
                                  >
                                    {po.Vendor_name || "—"}
                                  </Typography>
                                </Tooltip>
                              </TableCell>
                              <TableCell sx={{ px: 0.75 }}>
                                {linkedOrder ? (
                                  <Tooltip title={`${linkedOrder.Customer_name} · ${money(linkedOrder.totalAmount)}`}>
                                    <Chip
                                      size="small"
                                      color="success"
                                      variant="outlined"
                                      icon={<LinkIcon sx={{ fontSize: 12 }} />}
                                      label={`#${linkedOrder.Order_Number}`}
                                      onClick={() => handleOrderUpdateClick(linkedOrder)}
                                      sx={{ fontWeight: 700, height: 20, fontSize: "0.65rem" }}
                                    />
                                  </Tooltip>
                                ) : po.Order_uuid ? (
                                  <Tooltip title="Linked to an order outside this date">
                                    <Chip size="small" variant="outlined" label="Linked" sx={{ fontWeight: 600 }} />
                                  </Tooltip>
                                ) : (
                                  <Tooltip title="This cost is not mapped to any order — click to link it">
                                    <Button
                                      size="small"
                                      color="warning"
                                      startIcon={<LinkOffIcon sx={{ fontSize: 14 }} />}
                                      onClick={() => { setLinkPO(po); setLinkOrderUuid(""); }}
                                      sx={{ borderRadius: 2, textTransform: "none", fontWeight: 700, py: 0.1, fontSize: "0.7rem" }}
                                    >
                                      Link
                                    </Button>
                                  </Tooltip>
                                )}
                              </TableCell>
                              <TableCell sx={{ px: 0.75 }}>
                                <Tooltip title={`${itemSummary} — click to open the PO`}>
                                  <Typography
                                    variant="caption"
                                    onClick={() => handleEditPOClick(po)}
                                    sx={{
                                      cursor: "pointer", display: "block", maxWidth: 90,
                                      overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                                      textDecoration: "underline dotted",
                                    }}
                                  >
                                    {itemSummary}
                                  </Typography>
                                </Tooltip>
                              </TableCell>
                              <TableCell sx={{ px: 0.75 }}>
                                <Typography variant="caption" color="text.secondary" sx={{ fontSize: "0.65rem" }}>
                                  {fmtDate(po.poDate || po.createdAt)}
                                </Typography>
                              </TableCell>
                              <TableCell align="right" sx={{ px: 0.75 }}>
                                <Typography variant="caption" fontWeight={700} color="error.dark">
                                  {poTotal(po) > 0 ? money(poTotal(po)) : "—"}
                                </Typography>
                              </TableCell>
                              <TableCell align="center" sx={{ px: 0.5 }}>
                                <Tooltip title="Edit PO">
                                  <IconButton size="small" sx={{ p: 0.4 }} color="primary" onClick={() => handleEditPOClick(po)}>
                                    <EditIcon fontSize="small" />
                                  </IconButton>
                                </Tooltip>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </TableContainer>
                )}
              </Paper>
            </Stack>
          )}
        </Box>
      </Box>

      {/* Full order details behind the narrow remark cell */}
      <Dialog open={!!remarkOrder} onClose={() => setRemarkOrder(null)} fullWidth maxWidth="sm">
        <DialogTitle sx={{ pb: 1 }}>
          <Typography variant="h6" fontWeight={800}>Order #{remarkOrder?.Order_Number}</Typography>
          <Typography variant="caption" color="text.secondary">
            {remarkOrder?.Customer_name} · {money(remarkOrder?.totalAmount || 0)} · {fmtDate(remarkOrder?.createdAt)}
          </Typography>
        </DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2}>
            {Array.isArray(remarkOrder?.Items) && remarkOrder.Items.length > 0 ? (
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell sx={{ fontWeight: 700 }}>Item</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700, width: 60 }}>Qty</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700, width: 80 }}>Rate</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700, width: 90 }}>Amount</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {remarkOrder.Items.map((it, i) => (
                    <TableRow key={i}>
                      <TableCell>
                        <Typography variant="body2" fontWeight={600}>{it.Item || "—"}</Typography>
                        {it.Remark && (
                          <Typography variant="caption" color="text.secondary">{it.Remark}</Typography>
                        )}
                      </TableCell>
                      <TableCell align="right">{it.Quantity}</TableCell>
                      <TableCell align="right">{money(it.Rate)}</TableCell>
                      <TableCell align="right">{money(it.Amount)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <Typography variant="body2" color="text.secondary">
                {remarkOrder?.orderNote || "No items on this order yet."}
              </Typography>
            )}

            {remarkOrder && (() => {
              const links = vendorLinksFor(remarkOrder);
              return (
                <Box>
                  <Typography variant="caption" color="text.secondary">Vendor mapping</Typography>
                  {links.mapped ? (
                    <Stack sx={{ mt: 0.5 }} spacing={0.5}>
                      {links.links.map((l, i) => (
                        <Stack key={i} direction="row" justifyContent="space-between">
                          <Typography variant="body2">{l.vendorName} <Typography component="span" variant="caption" color="text.secondary">({l.ref})</Typography></Typography>
                          <Typography variant="body2" fontWeight={700} color="error.dark">{money(l.amount)}</Typography>
                        </Stack>
                      ))}
                      <Divider />
                      <Stack direction="row" justifyContent="space-between">
                        <Typography variant="body2" fontWeight={700}>Net</Typography>
                        <Typography
                          variant="body2" fontWeight={800}
                          color={remarkOrder.totalAmount - links.vendorCost >= 0 ? "success.dark" : "error.dark"}
                        >
                          {money(remarkOrder.totalAmount - links.vendorCost)}
                        </Typography>
                      </Stack>
                    </Stack>
                  ) : (
                    <Alert severity="warning" sx={{ mt: 0.5, borderRadius: 2 }}>
                      No vendor mapped to this order yet.
                    </Alert>
                  )}
                </Box>
              );
            })()}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button
            onClick={() => { setAssignVendorOrder(remarkOrder); setRemarkOrder(null); }}
            sx={{ textTransform: "none", fontWeight: 700 }}
          >
            Assign vendor
          </Button>
          <Button onClick={() => setRemarkOrder(null)} variant="contained" sx={{ textTransform: "none" }}>
            Close
          </Button>
        </DialogActions>
      </Dialog>

      {/* Map an order to the vendor that did the work */}
      <AssignVendorDialog
        open={!!assignVendorOrder}
        order={assignVendorOrder}
        poIndex={poIndex}
        defaultDate={selectedDate}
        onClose={() => setAssignVendorOrder(null)}
        onAssigned={async (created) => {
          const names = (created || []).map((po) => po?.Vendor_name).filter(Boolean);
          toast.success(
            names.length > 1
              ? `Order mapped to ${names.length} vendors`
              : `Order mapped to ${names[0] || "vendor"}`
          );
          await refreshPurchaseOrders();
        }}
      />

      {/* Link a stray purchase order to a delivered order */}
      <Dialog open={!!linkPO} onClose={linkingPO ? undefined : () => setLinkPO(null)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ pb: 1 }}>
          <Typography variant="h6" fontWeight={800}>Link PO #{linkPO?.PO_Number}</Typography>
          <Typography variant="caption" color="text.secondary">
            {linkPO?.Vendor_name} · {money(poTotal(linkPO || {}))}
          </Typography>
        </DialogTitle>
        <DialogContent dividers>
          <TextField
            select
            fullWidth
            label="Customer order"
            value={linkOrderUuid}
            onChange={(e) => setLinkOrderUuid(e.target.value)}
            helperText={`Delivered orders for ${fmtDate(selectedDate)}`}
          >
            {dateOrders.map((o) => (
              <MenuItem key={o.Order_uuid || o._id} value={o.Order_uuid}>
                #{o.Order_Number} — {o.Customer_name} · {money(o.totalAmount)}
              </MenuItem>
            ))}
          </TextField>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={() => setLinkPO(null)} disabled={linkingPO} sx={{ textTransform: "none" }}>Cancel</Button>
          <Button
            onClick={handleLinkPO}
            disabled={linkingPO || !linkOrderUuid}
            variant="contained"
            sx={{ textTransform: "none", fontWeight: 700 }}
          >
            {linkingPO ? "Linking…" : "Link"}
          </Button>
        </DialogActions>
      </Dialog>

      {/* UpdateDelivery — renders its own fixed overlay */}
      {editOpen && (
        <UpdateDelivery
          mode="edit"
          order={selectedOrder || {}}
          onClose={closeEditModal}
          onOrderPatched={(id, patch) => upsertOrderPatch(id, patch)}
          onOrderReplaced={(full) => upsertOrderReplace(full)}
        />
      )}

      <CustomerAccountDialog order={customerOrder} onClose={() => setCustomerOrder(null)} onSaved={(data, order) => { setCustomers(prev => ({ ...prev, [data.patch.Customer_uuid]: data.customerName })); upsertOrderPatch(order.orderId, data.patch); }} />
      {/* OrderUpdate modal */}
      <Dialog
        open={orderUpdateOpen}
        onClose={closeOrderUpdateModal}
        fullWidth
        maxWidth="xl"
        TransitionProps={{
          onExited: () => { if (!editOpen) setSelectedOrder(null); },
        }}
      >
        <DialogTitle sx={{ display: "flex", alignItems: "center", gap: 1 }}>
          Order Details
          <Box sx={{ flex: 1 }} />
          <IconButton onClick={closeOrderUpdateModal}><CloseIcon /></IconButton>
        </DialogTitle>
        <DialogContent dividers>
          <OrderUpdate
            order={selectedOrder || {}}
            onClose={closeOrderUpdateModal}
            onOrderPatched={(id, patch) => upsertOrderPatch(id, patch)}
            onOrderReplaced={(full) => upsertOrderReplace(full)}
          />
        </DialogContent>
      </Dialog>

      {/* PO Edit Dialog */}
      <Dialog open={editPOOpen} onClose={() => setEditPOOpen(false)} fullWidth maxWidth="md">
        <DialogTitle sx={{ display: "flex", alignItems: "center", gap: 1 }}>
          PO #{editPO?.PO_Number} — {editPO?.Vendor_name || ""}
          <Box sx={{ flex: 1 }} />
          <IconButton onClick={() => setEditPOOpen(false)}><CloseIcon /></IconButton>
        </DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} sx={{ pt: 1 }}>
            {/* Items table */}
            <Box>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
                <Typography variant="subtitle2" fontWeight={700}>Items</Typography>
                <Button size="small" startIcon={<AddIcon />} onClick={addPOItem}
                  sx={{ textTransform: "none" }}>
                  Add Item
                </Button>
              </Stack>
              {Array.isArray(editPO?.Items) && editPO.Items.length > 0 ? (
                <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 2 }}>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell sx={{ fontWeight: 700 }}>Item Name</TableCell>
                        <TableCell align="center" sx={{ fontWeight: 700, width: 80 }}>Qty</TableCell>
                        <TableCell align="center" sx={{ fontWeight: 700, width: 80 }}>Rate</TableCell>
                        <TableCell align="right" sx={{ fontWeight: 700, width: 90 }}>Amount</TableCell>
                        <TableCell sx={{ width: 44 }} />
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {editPO.Items.map((item, idx) => (
                        <TableRow key={idx}>
                          <TableCell>
                            <TextField
                              size="small" fullWidth variant="standard"
                              placeholder="Item name"
                              value={item.itemName || item.Item || ""}
                              onChange={(e) => {
                                const items = editPO.Items.map((it, i) =>
                                  i === idx ? { ...it, itemName: e.target.value } : it
                                );
                                setEditPO((p) => ({ ...p, Items: items }));
                              }}
                            />
                          </TableCell>
                          <TableCell align="center">
                            <TextField
                              size="small" type="number" variant="standard"
                              inputProps={{ min: 0, style: { textAlign: "center" } }}
                              value={item.qty ?? item.Quantity ?? 0}
                              onChange={(e) => {
                                const qty = Number(e.target.value);
                                const items = editPO.Items.map((it, i) =>
                                  i === idx ? { ...it, qty, amount: qty * Number(it.rate ?? it.Rate ?? 0) } : it
                                );
                                setEditPO((p) => ({ ...p, Items: items }));
                              }}
                              sx={{ width: 64 }}
                            />
                          </TableCell>
                          <TableCell align="center">
                            <TextField
                              size="small" type="number" variant="standard"
                              inputProps={{ min: 0, style: { textAlign: "center" } }}
                              value={item.rate ?? item.Rate ?? 0}
                              onChange={(e) => {
                                const rate = Number(e.target.value);
                                const items = editPO.Items.map((it, i) =>
                                  i === idx ? { ...it, rate, amount: rate * Number(it.qty ?? it.Quantity ?? 0) } : it
                                );
                                setEditPO((p) => ({ ...p, Items: items }));
                              }}
                              sx={{ width: 64 }}
                            />
                          </TableCell>
                          <TableCell align="right">
                            <Typography variant="body2" fontWeight={700} color="error.dark">
                              {money((item.amount ?? item.Amount ?? 0))}
                            </Typography>
                          </TableCell>
                          <TableCell align="center">
                            <Tooltip title="Remove item">
                              <IconButton
                                size="small" color="error"
                                onClick={() => setEditPO((p) => ({ ...p, Items: p.Items.filter((_, i) => i !== idx) }))}
                              >
                                <DeleteIcon fontSize="small" />
                              </IconButton>
                            </Tooltip>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              ) : (
                <Typography variant="body2" color="text.secondary" sx={{ py: 0.5 }}>
                  No items. Click &quot;Add Item&quot; to add one.
                </Typography>
              )}
            </Box>

            {/* Additional Charges */}
            <Box>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
                <Typography variant="subtitle2" fontWeight={700}>Additional Charges</Typography>
                <Button size="small" startIcon={<AddIcon />} onClick={addPOExtraCharge}
                  sx={{ textTransform: "none" }}>
                  Add
                </Button>
              </Stack>
              {editPOExtraCharges.length === 0 ? (
                <Typography variant="body2" color="text.secondary" sx={{ py: 0.5 }}>
                  No additional charges. Click &quot;Add&quot; to add freight, packing, etc.
                </Typography>
              ) : (
                <Stack spacing={1}>
                  {editPOExtraCharges.map((charge, idx) => (
                    <Stack key={idx} direction="row" spacing={1} alignItems="center">
                      <TextField
                        size="small"
                        label="Label (e.g. Freight)"
                        value={charge.label}
                        onChange={(e) => updatePOExtraCharge(idx, "label", e.target.value)}
                        sx={{ flex: 2 }}
                      />
                      <TextField
                        size="small"
                        label="Amount"
                        type="number"
                        value={charge.amount}
                        onChange={(e) => updatePOExtraCharge(idx, "amount", e.target.value)}
                        sx={{ flex: 1 }}
                        inputProps={{ min: 0 }}
                      />
                      <IconButton size="small" color="error" onClick={() => removePOExtraCharge(idx)}>
                        <DeleteOutlineIcon fontSize="small" />
                      </IconButton>
                    </Stack>
                  ))}
                </Stack>
              )}
            </Box>

            {/* Grand Total */}
            {(() => {
              const itemsTotal = Array.isArray(editPO?.Items)
                ? editPO.Items.reduce((s, it) => s + Number(it.amount ?? it.Amount ?? 0), 0)
                : Number(editPO?.totalAmount || 0);
              const extrasTotal = editPOExtraCharges.reduce((s, c) => s + Number(c.amount || 0), 0);
              return (
                <Stack direction="row" justifyContent="space-between" alignItems="center"
                  sx={{ px: 1.5, py: 1, bgcolor: "error.50", borderRadius: 2 }}>
                  <Typography variant="subtitle2" fontWeight={700}>Grand Total</Typography>
                  <Typography variant="h6" fontWeight={900} color="error.dark">
                    {money(itemsTotal + extrasTotal)}
                  </Typography>
                </Stack>
              );
            })()}

            {/* Status */}
            <FormControl size="small" sx={{ maxWidth: 200 }}>
              <InputLabel>Status</InputLabel>
              <Select
                value={editPO?.status || "draft"}
                label="Status"
                onChange={(e) => setEditPO((p) => ({ ...p, status: e.target.value }))}
              >
                <MenuItem value="draft">Draft</MenuItem>
                <MenuItem value="sent">Sent</MenuItem>
                <MenuItem value="received">Received</MenuItem>
                <MenuItem value="cancelled">Cancelled</MenuItem>
              </Select>
            </FormControl>

            {/* Notes */}
            <TextField
              label="Notes"
              size="small"
              fullWidth
              multiline
              rows={2}
              value={editPO?.notes || ""}
              onChange={(e) => setEditPO((p) => ({ ...p, notes: e.target.value }))}
            />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button variant="outlined" onClick={() => setEditPOOpen(false)}
            sx={{ textTransform: "none" }}>
            Cancel
          </Button>
          <Button variant="contained" color="error" onClick={handleSavePO}
            sx={{ borderRadius: 2, textTransform: "none", fontWeight: 700 }}>
            Save PO
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
