/** Reusable, framework-free behavior for Motion In Ocean UI primitives. */
/**
 * Create a text-only element with the project's shared DOM construction behavior.
 *
 * @param document - Document used to create the element.
 * @param tagName - Supported semantic element tag.
 * @param className - CSS class applied to the element.
 * @param text - Literal text content; markup is never parsed.
 * @returns The created element with its class and text content set.
 */
export function createTextElement(document, tagName, className, text) {
    const element = document.createElement(tagName);
    element.className = className;
    element.textContent = text;
    return element;
}
/**
 * Build the reusable settings confirmation row from text-only child elements.
 *
 * @param document - Document used to create the elements.
 * @param change - Setting path and previous/new values to display.
 * @param formatValue - Formats a setting value for human-readable display.
 * @returns A list item for the settings confirmation dialog.
 */
export function createSettingsConfirmationChangeItem(document, change, formatValue) {
    const item = document.createElement("li");
    item.className = "settings-confirm-change-item";
    item.replaceChildren(createTextElement(document, "span", "settings-confirm-change-path", `${change.category}.${change.property}`), createTextElement(document, "span", "settings-confirm-change-values", `${formatValue(change.oldValue)} → ${formatValue(change.newValue)}`));
    return item;
}
/**
 * Build a reusable summary row for a setting overridden at runtime.
 *
 * @param document - Document used to create the elements.
 * @param item - Overridden setting and values to display.
 * @returns A summary row built with text-only DOM nodes.
 */
export function createSettingsOverrideSummaryItem(document, item) {
    const row = document.createElement("div");
    row.className = "settings-change-item";
    const path = createTextElement(document, "div", "settings-change-path", `${item.category}.${item.key}`);
    const values = document.createElement("div");
    values.className = "settings-change-values";
    const valueElements = [
        createTextElement(document, "span", "settings-change-value", `Current: ${String(item.value)}`),
        createTextElement(document, "span", "settings-change-value", `Default: ${String(item.envValue)}`),
    ];
    if (item.restartable) {
        valueElements.push(createTextElement(document, "span", "settings-change-badge", "Restart required"));
    }
    values.replaceChildren(...valueElements);
    row.replaceChildren(path, values);
    return row;
}
/** Set reusable feedback copy and its semantic visual tone. */
export function setFeedbackMessage(element, message, tone = "neutral") {
    if (!element)
        return;
    element.textContent = message;
    element.classList.toggle("ui-feedback--error", tone === "error");
    element.classList.toggle("ui-feedback--success", tone === "success");
}
/** Filter a collection of rows by their searchable text and status category. */
export function filterCollectionRows(rows, query, status) {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    const normalizedStatus = status.trim().toLocaleLowerCase();
    let visibleCount = 0;
    for (const row of rows) {
        const searchableText = (row.dataset.search || row.textContent || "").toLocaleLowerCase();
        const matchesQuery = normalizedQuery === "" || searchableText.includes(normalizedQuery);
        const matchesStatus = normalizedStatus === "" ||
            normalizedStatus === "all" ||
            row.dataset.status?.toLocaleLowerCase() === normalizedStatus;
        row.hidden = !(matchesQuery && matchesStatus);
        if (!row.hidden)
            visibleCount += 1;
    }
    return visibleCount;
}
/**
 * Create reusable lifecycle behavior for a native modal dialog.
 *
 * Native dialogs provide modal background isolation. This controller also keeps Tab and
 * Shift+Tab cycling inside dialog controls, handles Escape, and returns focus to the opener.
 *
 * @param dialog - Native dialog to control, or null when the component is unavailable.
 * @param initialFocus - Optional control to focus when the dialog opens.
 * @param fallbackFocus - Optional focus target used if the original opener is removed.
 * @returns Dialog lifecycle methods that safely handle missing or already-open dialogs.
 */
export function createModalDialogController(dialog, initialFocus = null, fallbackFocus = null) {
    let opener = null;
    let focusReturnPending = false;
    const restoreFocus = () => {
        if (!focusReturnPending)
            return;
        focusReturnPending = false;
        const previousOpener = opener;
        opener = null;
        const focusTarget = previousOpener?.isConnected ? previousOpener : fallbackFocus;
        if (focusTarget?.isConnected)
            focusTarget.focus();
    };
    const handleCancel = (event) => {
        if (!dialog?.open)
            return;
        event.preventDefault();
        controller.close();
    };
    const handleTabKeydown = (event) => {
        const keyboardEvent = event;
        if (!dialog?.open || keyboardEvent.key !== "Tab")
            return;
        const focusableElements = dialog.querySelectorAll('a[href], area[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])');
        const firstElement = focusableElements[0];
        const lastElement = focusableElements[focusableElements.length - 1];
        if (!firstElement || !lastElement) {
            keyboardEvent.preventDefault();
            if (initialFocus?.isConnected)
                initialFocus.focus();
            return;
        }
        const activeElement = dialog.ownerDocument.activeElement;
        if (keyboardEvent.shiftKey && activeElement === firstElement) {
            keyboardEvent.preventDefault();
            lastElement.focus();
        }
        else if (!keyboardEvent.shiftKey && activeElement === lastElement) {
            keyboardEvent.preventDefault();
            firstElement.focus();
        }
    };
    const handleClose = () => restoreFocus();
    dialog?.addEventListener("cancel", handleCancel);
    dialog?.addEventListener("keydown", handleTabKeydown);
    dialog?.addEventListener("close", handleClose);
    const controller = {
        open() {
            if (!dialog || dialog.open)
                return false;
            const activeElement = dialog.ownerDocument.activeElement;
            opener = activeElement && typeof activeElement.focus === "function" ? activeElement : null;
            focusReturnPending = true;
            try {
                dialog.showModal();
            }
            catch {
                opener = null;
                focusReturnPending = false;
                return false;
            }
            if (initialFocus?.isConnected)
                initialFocus.focus();
            return true;
        },
        close() {
            if (!dialog?.open)
                return;
            dialog.close();
            restoreFocus();
        },
        isOpen() {
            return dialog?.open ?? false;
        },
    };
    return controller;
}
/**
 * Show a reusable native confirmation dialog and resolve true only on confirmation.
 *
 * Escape and Cancel resolve false. If the invoking control is removed while the
 * dialog is open, focus moves to the supplied connected fallback after closing.
 */
export function confirmInDialog(dialog, options) {
    if (!dialog || dialog.open)
        return Promise.resolve(false);
    const title = dialog.querySelector("[data-confirm-title]");
    const message = dialog.querySelector("[data-confirm-message]");
    const cancelButton = dialog.querySelector("[data-confirm-cancel]");
    const confirmButton = dialog.querySelector("[data-confirm-accept]");
    if (!title || !message || !cancelButton || !confirmButton)
        return Promise.resolve(false);
    title.textContent = options.title;
    message.textContent = options.message;
    cancelButton.textContent = options.cancelLabel || "Cancel";
    confirmButton.textContent = options.confirmLabel;
    const invoker = dialog.ownerDocument.activeElement;
    return new Promise((resolve) => {
        const onClose = () => {
            if (invoker && !invoker.isConnected && options.fallbackFocus?.isConnected) {
                options.fallbackFocus.focus();
            }
            resolve(dialog.returnValue === "confirm");
        };
        dialog.returnValue = "";
        dialog.addEventListener("close", onClose, { once: true });
        try {
            dialog.showModal();
        }
        catch {
            dialog.removeEventListener("close", onClose);
            resolve(false);
        }
    });
}
