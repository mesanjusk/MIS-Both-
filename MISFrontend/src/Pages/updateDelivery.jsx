// src/Pages/updateDelivery.jsx — strictly matches your backend
// ✅ ONLY calls PUT /order/updateDelivery/:id (no POST fallback)
// ✅ react-hot-toast
// ✅ keeps your caching + invoice flow

import { useEffect, useState, useCallback, useRef, lazy, Suspense, useMemo } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import axios from "../apiClient.js";
import Select from "react-select";
import toast from "react-hot-toast";
import normalizeWhatsAppNumber from "../utils/normalizeNumber";
import { isSalesInvoiceTransaction } from "../utils/voucher";
import { LoadingSpinner } from "../Components";
import LinePriceChoices from "../Components/itemPrices/LinePriceChoices";
import useBillingItems from "../Components/itemPrices/useBillingItems";
import {
  applyChoice, applyQuote, applyRateEdit, billingInfo, choicePayload, clearPricing, mayChangeRate, rateLocked, releaseRate, restorePriceListRate, seedPricing,
} from "../Components/itemPrices/linePricing";

const InvoiceModal = lazy(() => import("../Components/InvoiceModal"));

const MIN_SAVE_MS = 600;
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

const ciCompare = (a = "", b = "") =>
  String(a || "").localeCompare(String(b || ""), undefined, { sensitivity: "base" });

const n2 = (v) => (Number.isFinite(+v) ? +v : 0);

const memoryCache = { customers: null, items: null, ts: 0 };

let lineSeq = 0;
const newLineKey = () => `line-${++lineSeq}`;
const emptyLine = (Remark = "") => ({ _key: newLineKey(), Item: "", Quantity: 0, Rate: 0, Amount: 0, Priority: "Normal", Remark });

function readSessionCache() {
  try {
    const raw = sessionStorage.getItem("UpdateDelivery.cache.v1");
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeSessionCache(data) {
  try {
    sessionStorage.setItem("UpdateDelivery.cache.v1", JSON.stringify(data));
  } catch {
    // Storage full or blocked: the cache is only a speed-up.
  }
}

async function getCustomersAndItems() {
  const now = Date.now();
  if (memoryCache.customers && memoryCache.items && now - memoryCache.ts < CACHE_TTL_MS) {
    return { customers: memoryCache.customers, items: memoryCache.items };
  }
  const sess = readSessionCache();
  if (sess && now - sess.ts < CACHE_TTL_MS) {
    memoryCache.customers = sess.customers;
    memoryCache.items = sess.items;
    memoryCache.ts = sess.ts;
    return { customers: sess.customers, items: sess.items };
  }

  const [custRes, itemRes] = await Promise.all([
    axios.get(`/api/customers/GetCustomersList?page=1&limit=1000`),
    axios.get(`/api/items/GetItemList?page=1&limit=1000`),
  ]);

  const customers = (custRes?.data?.result || [])
    .slice()
    .sort((a, b) => ciCompare(a?.Customer_name, b?.Customer_name));
  const items = (itemRes?.data?.result || [])
    .slice()
    .sort((a, b) => ciCompare(a?.Item_name, b?.Item_name));

  memoryCache.customers = customers;
  memoryCache.items = items;
  memoryCache.ts = now;
  writeSessionCache({ customers, items, ts: now });

  return { customers, items };
}

export default function UpdateDelivery({
  onClose,
  order = {},
  mode = "edit",
  onOrderPatched = () => {},
  // The sale-invoice posting this editor was opened on (ledger "Edit" flow).
  // When given, that posting is the one updated instead of looking one up.
  invoiceTxn = null,
  onSaved = () => {},
}) {
  const navigate = useNavigate();
  const location = useLocation();

  const [orderId, setOrderId] = useState("");
  const [Customer_uuid, setCustomer_uuid] = useState("");
  const [items, setItems] = useState(() => [emptyLine()]);
  const [extraCharges, setExtraCharges] = useState([]);
  const [Customer_name, setCustomer_name] = useState("");
  const [customers, setCustomers] = useState([]);
  const [itemOptions, setItemOptions] = useState([]);
  // Item name → Item_uuid, for items with options & prices, designs or add-ons.
  const [itemUuidByName, setItemUuidByName] = useState({});
  const billing = useBillingItems();
  // Sent back with every price; true only for admins (the server checks again).
  const [canChangeRate, setCanChangeRate] = useState(false);
  const [loggedInUser, setLoggedInUser] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [customerMap, setCustomerMap] = useState({});
  const [customerMobile, setCustomerMobile] = useState("");
  const [loadingLists, setLoadingLists] = useState(false);
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);

  // Lists that show this editor (Deliveries, Bills) drop the order — and close
  // the editor with it — the moment it becomes billable. Doing that while the
  // invoice is on screen would take the download / share buttons away before
  // anyone could use them, so the parent is told only once the invoice modal
  // has been closed.
  const pendingNotifyRef = useRef(null);

  const flushPendingNotify = useCallback(() => {
    const notify = pendingNotifyRef.current;
    pendingNotifyRef.current = null;
    notify?.();
  }, []);

  // Never swallow the update if this editor goes away some other way.
  useEffect(() => () => { pendingNotifyRef.current?.(); }, []);

  /* ---------------------- auth ---------------------- */
  useEffect(() => {
    const userNameFromState = location.state?.id;
    const logInUser = userNameFromState || localStorage.getItem("User_name");
    if (logInUser) setLoggedInUser(logInUser);
    else navigate("/login");
  }, [location.state, navigate]);

  /* -------------------- seed form -------------------- */
  useEffect(() => {
    if (mode === "edit" && (order?._id || order?.Order_id || order?.Order_uuid)) {
      const mongoId = order?._id || order?.Order_id || order?.Order_uuid || "";
      setOrderId(mongoId);

      setCustomer_uuid(order.Customer_uuid || "");

      // Extract remark from orderNote if it follows "orderNum - customer - remark - mobile" pattern
      const extractRemark = (note = "") => {
        if (!note) return "";
        const parts = note.split(" - ");
        if (parts.length >= 3) return parts[2].trim();
        return note.trim();
      };
      const fallbackRemark = extractRemark(order.orderNote || "");

      const seeded =
        Array.isArray(order.Items) && order.Items.length
          ? order.Items.map((it) => ({
              _key: newLineKey(),
              ...seedPricing(it),
              Item: it.Item || "",
              Quantity: n2(it.Quantity),
              Rate: n2(it.Rate),
              Amount: n2(it.Amount) || +(n2(it.Quantity) * n2(it.Rate)).toFixed(2),
              Priority: it.Priority || "Normal",
              Remark: it.Remark || fallbackRemark,
            }))
          : [emptyLine(fallbackRemark)];
      setItems(seeded);
      setExtraCharges(Array.isArray(order.extraCharges) ? [...order.extraCharges] : []);
      setCustomer_name(order.Customer_name || "");
    }
  }, [order, mode]);

  /* --------------- load customers/items (cached + sorted) --------------- */
  useEffect(() => {
    let mounted = true;
    setLoadingLists(true);
    getCustomersAndItems()
      .then(({ customers, items }) => {
        if (!mounted) return;
        const sortedCustomers = customers.slice().sort((a, b) => ciCompare(a?.Customer_name, b?.Customer_name));
        const sortedItemNames = items.map((it) => it.Item_name).sort(ciCompare);

        setCustomers(sortedCustomers);
        const map = {};
        for (const c of sortedCustomers) map[c.Customer_uuid] = c.Customer_name;
        setCustomerMap(map);
        const found = sortedCustomers.find((c) => c.Customer_uuid === Customer_uuid);
        if (found) {
          setCustomer_name(found.Customer_name);
          setCustomerMobile(found.Mobile_number);
        }
        setItemOptions(sortedItemNames);
        const uuids = {};
        for (const it of items) if (it?.Item_name && it?.Item_uuid) uuids[it.Item_name] = it.Item_uuid;
        setItemUuidByName(uuids);
      })
      .catch((e) => {
        console.error(e);
        toast.error("Error loading lists");
      })
      .finally(() => mounted && setLoadingLists(false));
    return () => {
      mounted = false;
    };
  }, [Customer_uuid]);

  /* --------------------- helpers --------------------- */
  const extractServerMessage = (err) => {
    const d = err?.response?.data;
    return (
      (d && (d.error || d.message || d.msg)) ||
      (typeof d === "string" ? d : "") ||
      err?.message ||
      "Unknown error"
    );
  };

  const handleItemChange = (index, key, value) => {
    setItems((prev) => {
      const updated = [...prev];
      let line = { ...updated[index] };
      if (key === "Rate") {
        updated[index] = applyRateEdit(line, value);
        return updated;
      }
      if (key === "Item" && value !== line.Item) line = clearPricing(line);
      if (key === "Quantity") {
        line = releaseRate(line);
        line.Quantity = n2(value);
      } else line[key] = value;
      line.Amount = +(n2(line.Quantity) * n2(line.Rate)).toFixed(2);
      updated[index] = line;
      return updated;
    });
  };

  // Price-list updates arrive by line key, so deleting or sorting rows meanwhile is safe.
  const patchLine = useCallback((lineKey, fn) => {
    setItems((prev) => prev.map((l) => (l._key === lineKey ? fn(l) : l)));
  }, []);
  const pricedInfo = (line) => billingInfo(billing, { name: line.Item, itemUuid: itemUuidByName[line.Item], choice: line.priceChoice });

  const addNewItem = () => {
    if (items.some((i) => !i.Item || !i.Quantity || !i.Rate)) {
      toast.error("Please complete existing item rows first");
      return;
    }
    setItems((prev) => [...prev, emptyLine()]);
  };

  const sortLinesAZ = () => {
    setItems((prev) => [...prev].sort((a, b) => ciCompare(a?.Item, b?.Item)));
  };

  const validateForm = () => {
    if (!Customer_uuid) {
      toast.error("Please select a customer");
      return false;
    }
    for (const item of items) {
      if (!item.Item || item.Quantity <= 0 || item.Rate <= 0) {
        toast.error("Each item must have a name, quantity > 0 and rate > 0");
        return false;
      }
    }
    return true;
  };

  const smoothSave = useCallback(async (fn) => {
    setIsSubmitting(true);
    const start = Date.now();
    try {
      await fn();
    } finally {
      const elapsed = Date.now() - start;
      if (elapsed < MIN_SAVE_MS) {
        await new Promise((r) => setTimeout(r, MIN_SAVE_MS - elapsed));
      }
      setIsSubmitting(false);
    }
  }, []);

  /* ---------------------- submit ---------------------- */
  const submit = async () => {
    if (!validateForm() || isSubmitting) return;

    await smoothSave(async () => {
      try {
        const idForApi = orderId;
        if (!idForApi) {
          toast.error("No id found for this order.");
          return;
        }

        const itemLines = items.map((i) => {
          const priceChoice = choicePayload(i, pricedInfo(i));
          return {
            Item: i.Item,
            Quantity: n2(i.Quantity),
            Rate: n2(i.Rate),
            Amount: +(n2(i.Amount) || (n2(i.Quantity) * n2(i.Rate))).toFixed(2),
            Priority: i.Priority || "Normal",
            Remark: i.Remark || "",
            ...(priceChoice ? { priceChoice } : {}),
          };
        });

        const validCharges = extraCharges
          .filter((c) => c.label?.trim() && Number(c.amount) > 0)
          .map((c) => ({ label: String(c.label).trim(), amount: Number(c.amount) }));

        // The ledger must carry what the invoice shows, extra charges included.
        const itemsTotal = +itemLines.reduce((s, i) => s + (Number(i.Amount) || 0), 0).toFixed(2);
        const chargesTotal = +validCharges.reduce((s, c) => s + (Number(c.amount) || 0), 0).toFixed(2);
        const totalAmount = +(itemsTotal + chargesTotal).toFixed(2);
        const resolvedName = customerMap[Customer_uuid] || Customer_name || Customer_uuid;
        const orderUuid = order.Order_uuid || null;

        // ── Step 1: create/update transaction FIRST so we get UUID + ID back ──
        let invoiceTxnUuid = null;
        let invoiceTxnId = null;
        try {
          // Reuse the posting this editor was opened on; otherwise find the one
          // already raised for the order so an edit updates the ledger row
          // instead of posting a second sale.
          let existingInvoice = invoiceTxn || null;
          if (!existingInvoice && orderUuid) {
            const existing = await axios.get(`/api/transaction`, { params: { orderUuid, limit: 5 } });
            existingInvoice = (existing?.data?.result || []).find(
              (t) => t.Source === "invoice" || isSalesInvoiceTransaction(t)
            ) || null;
          }

          const journal = [
            { Account_id: Customer_uuid, Account_name: resolvedName, Type: "Debit",  Amount: totalAmount },
            { Account_id: "Sales",       Account_name: "Sales",       Type: "Credit", Amount: totalAmount },
          ];
          const txnPayload = {
            // Retain a ledger narration edited from the Statement while
            // updating invoice items/rates. New invoices still use the party.
            Description:      String(existingInvoice?.Description || '').trim() || resolvedName,
            Order_uuid:       orderUuid || existingInvoice?.Order_uuid || null,
            Order_number:     order.Order_Number || existingInvoice?.Order_number || null,
            // Keep the original invoice date on an edit; only a new invoice is dated today.
            Transaction_date: existingInvoice?.Transaction_date
              ? new Date(existingInvoice.Transaction_date).toISOString()
              : new Date().toISOString(),
            Total_Credit:     totalAmount,
            Total_Debit:      totalAmount,
            Payment_mode:     Customer_uuid,
            Journal_entry:    journal,
            Created_by:       existingInvoice?.Created_by || loggedInUser,
            Customer_uuid:    Customer_uuid || null,
            Source:           existingInvoice?.Source || "invoice",
          };

          const txnRes = existingInvoice?.Transaction_uuid
            ? await axios.put(`/api/transaction/${existingInvoice.Transaction_uuid}`, txnPayload)
            : await axios.post(`/api/transaction/addTransaction`, txnPayload);

          if (txnRes?.data?.success) {
            invoiceTxnUuid = txnRes.data.result?.Transaction_uuid || null;
            invoiceTxnId   = txnRes.data.result?.Transaction_id   ?? null;
          } else {
            console.warn("Transaction save failed:", txnRes?.data);
            toast.error(txnRes?.data?.message || "Transaction save failed");
          }
        } catch (txErr) {
          const msg = extractServerMessage(txErr);
          console.error("Transaction error:", txErr?.response?.status, msg);
          toast.error(`Transaction error: ${msg}`);
        }

        // ── Step 2: update order with items + transaction back-reference ──
        const orderPayload = {
          Customer_uuid,
          Items: itemLines,
          extraCharges: validCharges,
          ...(invoiceTxnUuid ? { invoiceTxnUuid, invoiceTxnId } : {}),
        };
        const response = await axios.put(`/api/orders/updateDelivery/${idForApi}`, orderPayload);

        if (!response?.data?.success) {
          console.error("updateDelivery response without success=true:", response?.data);
          toast.error(response?.data?.message || "Order save failed");
          return;
        }

        const patchId = order.Order_uuid || order._id || orderId;
        pendingNotifyRef.current = () => {
          onOrderPatched(patchId, {
            Items: itemLines,
            Customer_uuid,
            Customer_name: resolvedName,
            ...(invoiceTxnUuid ? { invoiceTxnUuid, invoiceTxnId } : {}),
          });

          onSaved({
            Order_uuid: order.Order_uuid || null,
            Order_Number: order.Order_Number || null,
            Items: itemLines,
            extraCharges: validCharges,
            totalAmount,
            invoiceTxnUuid,
            invoiceTxnId,
          });
        };

        toast.success("Order saved");
        setShowInvoiceModal(true);
      } catch (err) {
        const status = err?.response?.status;
        const msg = extractServerMessage(err);
        console.error("Submit error:", status, msg, err?.response?.data);
        toast.error(`Save failed${status ? ` (${status})` : ""}: ${msg}`);
      }
    });
  };

  /* ------------------- WhatsApp share ------------------- */
  const handleWhatsApp = async (pdfUrl = "") => {
    const totalAmount = items.reduce((sum, i) => sum + (Number(i.Amount) || 0), 0);
    const mobile =
      customerMobile || customers.find((c) => c.Customer_uuid === Customer_uuid)?.Mobile_number;

    if (!mobile) {
      toast.error("Customer mobile number not found");
      return;
    }

    const number = normalizeWhatsAppNumber(mobile);
    const message = `Hi ${customerMap[Customer_uuid] || Customer_name}, your order has been delivered. Amount: ₹${totalAmount}`;
    // /api/whatsapp/send-message is the staff send path (24h window + rate
    // limit applied server-side). The old `/whatsapp/send-test` URL had no
    // route at all, so this button always failed.
    const payload = pdfUrl
      ? { to: number, type: "document", documentUrl: pdfUrl, filename: "Invoice.pdf", caption: message }
      : { to: number, type: "text", text: message };

    try {
      const res = await axios.post(`/api/whatsapp/send-message`, payload);
      if (res.data?.success || res.status === 200) toast.success("✅ WhatsApp message sent");
      else {
        console.error("⚠️ WhatsApp API error response:", res.data);
        toast.error("❌ WhatsApp sending failed");
      }
    } catch (err) {
      const status = err?.response?.status;
      const msg = extractServerMessage(err);
      console.error("❌ WhatsApp error:", status, msg);
      toast.error(`WhatsApp error (${status || "ERR"}): ${msg}`);
    }
  };

  const selectOptions = useMemo(
    // Each wedding card number can be picked like an item.
    () => [...new Set([...itemOptions, ...billing.cards.map((c) => c.name)])].sort(ciCompare).map((i) => ({ label: i, value: i })),
    [itemOptions, billing]
  );

  return (
    <>
      <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center">
        <div className="bg-white p-6 rounded shadow-md w-full max-w-3xl relative">
          <div className="relative mb-4 pr-12">
  <h2 className="text-xl font-bold">
    {mode === "edit" ? `#${order.Order_Number || "—"} — Invoice` : "New Delivery"}
  </h2>

  {loadingLists && (
    <div className="mt-1 flex items-center text-sm text-gray-500">
      <LoadingSpinner size={20} className="mr-2" /> Loading lists…
    </div>
  )}

  {/* ✅ Top-right close button */}
  <button
    type="button"
    aria-label="Close"
    onClick={() => {
      setShowInvoiceModal(false);
      flushPendingNotify();
      onClose?.();
    }}
    className="absolute top-0 right-0 inline-flex h-9 w-9 items-center justify-center rounded-full border border-gray-200 text-gray-600 hover:text-red-600 hover:bg-red-50"
  >
    <span className="text-lg leading-none">×</span>
  </button>
</div>


          <form
            className="grid grid-cols-1 gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <div>
              <label className="block font-semibold">Customer</label>
              {mode === "edit" && Customer_name ? (
                <div className="w-full border p-2 rounded bg-gray-50 font-semibold text-gray-700">
                  {Customer_name}
                </div>
              ) : (
                <select
                  value={Customer_uuid}
                  onChange={(e) => setCustomer_uuid(e.target.value)}
                  className="w-full border p-2 rounded disabled:opacity-60"
                  disabled={loadingLists}
                >
                  <option value="">Select customer</option>
                  {customers.map((c) => (
                    <option key={c.Customer_uuid} value={c.Customer_uuid}>
                      {c.Customer_name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {items.map((item, index) => {
              const priced = pricedInfo(item);
              const locked = rateLocked(item, canChangeRate);
              return (
              <div key={item._key || index} className="grid grid-cols-1 md:grid-cols-6 gap-2 items-center">
                <Select
                  className="md:col-span-2"
                  options={selectOptions}
                  value={item.Item ? { label: item.Item, value: item.Item } : null}
                  onChange={(opt) => handleItemChange(index, "Item", opt?.value || "")}
                  placeholder={loadingLists ? "Loading…" : "Select item"}
                  isDisabled={loadingLists}
                />

                <input
                  type="number"
                  placeholder="Qty"
                  value={item.Quantity || ""}
                  onChange={(e) => handleItemChange(index, "Quantity", e.target.value)}
                  className="border p-2 rounded"
                />

                <input
                  type="number"
                  placeholder="Rate"
                  aria-label="Rate"
                  value={item.Rate || ""}
                  onChange={(e) => handleItemChange(index, "Rate", e.target.value)}
                  readOnly={locked}
                  title={locked ? "Rate from the item's price list. Only admins can change it." : undefined}
                  className={`border p-2 rounded ${locked ? "bg-gray-100 text-gray-600" : ""}`}
                />

                <div className="border p-2 bg-gray-100 rounded text-gray-700 font-semibold">
                  ₹{Number(item.Amount || 0).toLocaleString("en-IN")}
                </div>

                <button
                  type="button"
                  onClick={() => setItems((prev) => prev.filter((_, i) => i !== index))}
                  disabled={items.length === 1}
                  className="flex items-center justify-center h-10 w-10 rounded border border-red-200 text-red-500 hover:bg-red-50 disabled:opacity-30 disabled:cursor-not-allowed"
                  title="Delete row"
                >
                  🗑
                </button>

                {priced && (
                  <div className="md:col-span-6">
                    <LinePriceChoices
                      itemUuid={priced.itemUuid}
                      info={priced}
                      qty={item.Quantity}
                      rate={n2(item.Rate)}
                      choice={item.priceChoice}
                      onChoice={(choice) => patchLine(item._key, (l) => applyChoice(l, choice))}
                      onQuote={(q, extra) => {
                        if (typeof extra?.canChangeRate === "boolean" && (q || extra.message)) setCanChangeRate(extra.canChangeRate);
                        patchLine(item._key, (l) => applyQuote(l, q, extra));
                      }}
                    />
                    {item.rateEdited && item.quoted && (
                      <div className="mt-1 flex items-center gap-2 text-xs text-amber-700" role="note">
                        <span>{`Rate changed by hand · price list gives ₹${Number(item.quoted.amount).toLocaleString("en-IN")}`}</span>
                        {mayChangeRate(item, canChangeRate) && (
                          <button type="button" className="underline" onClick={() => patchLine(item._key, restorePriceListRate)}>
                            Use price list
                          </button>
                        )}
                      </div>
                    )}
                    {item.noPrice && (
                      <p className="mt-1 text-xs text-gray-600">Not in the price list: type the rate.</p>
                    )}
                  </div>
                )}

                <input
                  type="text"
                  placeholder="Remark (this line)"
                  value={item.Remark || ""}
                  onChange={(e) => handleItemChange(index, "Remark", e.target.value)}
                  className="md:col-span-6 border p-2 rounded"
                />
              </div>
              );
            })}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={addNewItem}
                className="bg-blue-500 text-white px-3 py-1 rounded"
                disabled={loadingLists}
              >
                + Add Item
              </button>

              <button
                type="button"
                onClick={sortLinesAZ}
                className="bg-gray-100 border px-3 py-1 rounded hover:bg-gray-200"
                disabled={items.length < 2}
              >
                Sort A→Z
              </button>
            </div>

            {/* Additional Charges */}
            <div className="border-t pt-3">
              <div className="flex items-center justify-between mb-2">
                <span className="font-semibold text-sm text-gray-700">Additional Charges</span>
                <button
                  type="button"
                  onClick={() => setExtraCharges((prev) => [...prev, { label: "", amount: "" }])}
                  className="text-blue-600 text-sm hover:underline"
                >
                  + Add
                </button>
              </div>
              {extraCharges.length === 0 && (
                <p className="text-xs text-gray-400 italic">No extra charges (e.g. freight, packing)</p>
              )}
              {extraCharges.map((c, idx) => (
                <div key={idx} className="flex gap-2 mb-1 items-center">
                  <input
                    type="text"
                    placeholder="Label (e.g. Freight)"
                    value={c.label}
                    onChange={(e) => setExtraCharges((prev) => prev.map((x, i) => i === idx ? { ...x, label: e.target.value } : x))}
                    className="border p-2 rounded flex-1 text-sm"
                  />
                  <input
                    type="number"
                    placeholder="Amount"
                    value={c.amount}
                    onChange={(e) => setExtraCharges((prev) => prev.map((x, i) => i === idx ? { ...x, amount: e.target.value } : x))}
                    className="border p-2 rounded w-24 text-sm"
                    min="0"
                  />
                  <button
                    type="button"
                    onClick={() => setExtraCharges((prev) => prev.filter((_, i) => i !== idx))}
                    className="text-red-500 hover:text-red-700 text-lg leading-none"
                    title="Remove"
                  >
                    🗑
                  </button>
                </div>
              ))}
            </div>

            {/* Grand Total */}
            <div className="flex items-center justify-between border-t pt-3">
              <span className="text-gray-500 text-sm">Grand Total</span>
              <span className="text-xl font-bold text-blue-700">
                ₹{(
                  items.reduce((s, i) => s + (Number(i.Amount) || 0), 0) +
                  extraCharges.reduce((s, c) => s + (Number(c.amount) || 0), 0)
                ).toLocaleString("en-IN")}
              </span>
            </div>

            <button
              type="submit"
              disabled={isSubmitting || loadingLists}
              className={`py-2 rounded text-white ${
                isSubmitting || loadingLists
                  ? "bg-gray-400 cursor-not-allowed"
                  : "bg-blue-600 hover:bg-blue-700"
              }`}
            >
              {isSubmitting ? "Saving…" : "Save & Generate Invoice"}
            </button>
          </form>
        </div>
      </div>

      <Suspense fallback={null}>
        <InvoiceModal
          open={showInvoiceModal}
          onClose={() => {
            setShowInvoiceModal(false);
            flushPendingNotify();
          }}
          orderNumber={order.Order_Number}
          dateStr={
            invoiceTxn?.Transaction_date
              ? new Date(invoiceTxn.Transaction_date).toLocaleDateString("en-GB")
              : ""
          }
          partyName={customerMap[Customer_uuid] || Customer_name}
          items={items}
          extraCharges={extraCharges}
          customerMobile={customerMobile}
          onWhatsApp={handleWhatsApp}
          onReady={() => {}}
        />
      </Suspense>
    </>
  );
}
