import { dispatchFieldInputEvent } from "./frameEvents"

/**
 * In-page (click-to-edit) editing of plain-text fields.
 *
 * Off until Content Manager turns it on in its "ready" reply (`features.inlineEdit`), so a
 * site that upgrades the SDK never gets editable text in front of a Content Manager that
 * can't save it. Rich-text (`data-agility-html`) and fields holding markup (links, images)
 * keep the sidebar-only behaviour.
 *
 * Fields are wired up whenever components are decorated, even while it's off, and the
 * setting switches every wired field on or off, so it doesn't matter whether "ready"
 * arrives before or after the page's components are decorated.
 */
let inlineEditEnabled = false
const wiredFields = new Set<HTMLElement>()

const applyEditable = (el: HTMLElement) => {
  if (!el.isConnected) {
    wiredFields.delete(el)
    return
  }
  el.classList.toggle("agility-inline-edit", inlineEditEnabled)
  if (!inlineEditEnabled) {
    el.contentEditable = "false"
    el.classList.remove("agility-inline-editing")
    return
  }
  // plain text only, so Ctrl+B, drag and drop or undo can't put markup in the page
  el.contentEditable = "plaintext-only"
  if (el.contentEditable !== "plaintext-only") el.contentEditable = "true"
}

export const setInlineEditEnabled = (enabled: boolean) => {
  inlineEditEnabled = enabled
  wiredFields.forEach(applyEditable)
}

export const isInlineEditEnabled = () => inlineEditEnabled

// a field's current text, without the injected edit button; non-breaking spaces the editor
// inserts at the ends and between double spaces become ordinary ones
const readFieldText = (field: Element): string => {
  const clone = field.cloneNode(true) as HTMLElement
  clone.querySelectorAll(".agility-field-edit").forEach((b) => b.remove())
  return (clone.textContent ?? "").replace(/ /g, " ").trim()
}

// only plain text: no child elements apart from our own edit button. Text inside a button
// can't be edited reliably (in Firefox a space presses the button), so that's left alone.
const isPlainTextField = (field: Element) =>
  !field.hasAttribute("data-agility-html") &&
  !field.parentElement?.closest("button") &&
  Array.from(field.children).every((child) => child.classList.contains("agility-field-edit"))

/**
 * Wire a plain-text field for editing in place. Typing streams the new value to Content
 * Manager in a `field-input` event; Content Manager writes it into the open item's form,
 * the same way the sidebar text box does, and the user saves it from there.
 */
export const enableInlineEdit = (
  field: Element,
  contentID: number,
  fieldName: string,
  pageID: number,
  isNestedListItem: boolean
) => {
  const el = field as HTMLElement
  if (wiredFields.has(el) || !isPlainTextField(field)) return
  wiredFields.add(el)
  el.spellcheck = false

  // the injected edit button must not become editable content
  field
    .querySelectorAll(".agility-field-edit")
    .forEach((b) => ((b as HTMLElement).contentEditable = "false"))

  // A triple-click selects into the injected edit button, which isn't editable; typing then
  // deletes the text but can't insert any, and the field ends up empty. Keep the selection
  // on the text, before the button.
  const keepSelectionOffButton = () => {
    if (!inlineEditEnabled) return
    const selection = window.getSelection()
    if (!selection || selection.rangeCount === 0) return
    const range = selection.getRangeAt(0)
    const button = field.querySelector(".agility-field-edit")
    if (!button || !field.contains(range.commonAncestorContainer)) return
    if (!range.intersectsNode(button)) return
    const clamped = range.cloneRange()
    if (button.contains(range.startContainer)) clamped.setStartBefore(button)
    clamped.setEndBefore(button)
    selection.removeAllRanges()
    selection.addRange(clamped)
  }

  // select-all would also take in the button, so select just the field's text
  const selectFieldText = () => {
    const selection = window.getSelection()
    if (!selection) return
    const range = document.createRange()
    range.selectNodeContents(field)
    const button = field.querySelector(".agility-field-edit")
    if (button) range.setEndBefore(button)
    selection.removeAllRanges()
    selection.addRange(range)
  }

  // the text when editing started: Escape goes back to it, and an unchanged field sends nothing
  let textAtFocus = ""
  let lastSent = ""
  let timer: ReturnType<typeof setTimeout> | undefined

  const send = () => {
    if (timer) clearTimeout(timer)
    timer = undefined
    const value = readFieldText(field)
    if (value === lastSent) return
    lastSent = value
    dispatchFieldInputEvent({ contentID, fieldName, value, pageID, isNestedListItem })
  }

  // a click in the field edits it; it mustn't follow a link or reach the site's own handlers
  el.addEventListener("click", (e) => {
    if (!inlineEditEnabled) return
    e.preventDefault()
    e.stopPropagation()
  })
  el.addEventListener("focus", () => {
    if (!inlineEditEnabled) return
    field.classList.add("agility-inline-editing")
    textAtFocus = lastSent = readFieldText(field)
  })
  el.addEventListener("blur", () => {
    field.classList.remove("agility-inline-editing")
    if (inlineEditEnabled) send()
  })
  el.addEventListener("mouseup", keepSelectionOffButton)
  el.addEventListener("keyup", keepSelectionOffButton)
  el.addEventListener("input", () => {
    if (!inlineEditEnabled) return
    if (timer) clearTimeout(timer)
    timer = setTimeout(send, 300)
  })
  el.addEventListener("keydown", (e: KeyboardEvent) => {
    if (!inlineEditEnabled) return
    // don't let typing trigger the site's own keyboard shortcuts
    e.stopPropagation()
    // Enter also commits an IME composition (Japanese, Chinese): leave that to the IME
    if (e.isComposing || e.keyCode === 229) return
    if (e.key === "Enter") {
      // keep text fields on one line: Enter commits
      e.preventDefault()
      el.blur()
    } else if (e.key === "Escape") {
      // Escape cancels: back to the text from when editing started
      e.preventDefault()
      const button = field.querySelector(".agility-field-edit")
      field.textContent = textAtFocus
      if (button) field.appendChild(button)
      el.blur()
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
      e.preventDefault()
      selectFieldText()
    }
  })
  // paste as plain text, so no markup from the clipboard lands in the field
  el.addEventListener("paste", (e: ClipboardEvent) => {
    if (!inlineEditEnabled) return
    e.preventDefault()
    const text = e.clipboardData?.getData("text/plain") ?? ""
    document.execCommand("insertText", false, text.replace(/\s*\n\s*/g, " "))
  })

  applyEditable(el)
}
