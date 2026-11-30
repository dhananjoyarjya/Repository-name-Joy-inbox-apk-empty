import { useEffect } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";

import { AuthProvider } from "./context/AuthContext";
import ProtectedRoute from "./components/ProtectedRoute";
import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import SubscriptionPage from "./pages/SubscriptionPage";
import AdminCustomersPage from "./pages/AdminCustomersPage";
import SubscriptionGate from "./components/SubscriptionGate";

export default function App() {
  useEffect(() => {
    function preventNonEditableContextMenu(event: MouseEvent) {
      if (!(event.target instanceof Element)) return;

      const editable = event.target.closest(
        "textarea, [contenteditable='true'], [contenteditable=''], input:not([type='button']):not([type='submit']):not([type='reset']):not([type='checkbox']):not([type='radio']):not([type='range']):not([type='color']):not([type='file']):not([type='image'])"
      );
      if (!editable) event.preventDefault();
    }

    document.addEventListener("contextmenu", preventNonEditableContextMenu, true);
    return () => {
      document.removeEventListener("contextmenu", preventNonEditableContextMenu, true);
    };
  }, []);

  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<Login />} />

          <Route element={<ProtectedRoute />}>
            <Route path="/plans" element={<SubscriptionPage />} />
            <Route path="/admin/customers" element={<AdminCustomersPage />} />
            <Route path="/" element={<SubscriptionGate><Dashboard /></SubscriptionGate>} />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
