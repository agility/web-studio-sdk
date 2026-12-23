// a link may point at a web page, an email address, a phone number, or a path on this site
const LINK_PROTOCOLS = ["http:", "https:", "mailto:", "tel:"]
// the only attributes carried over from a link field's value
const LINK_ATTRIBUTES = ["target", "rel", "title"]

const isAllowedLinkHref = (href: string): boolean => {
  try {
    // resolved the way the browser would follow it, so relative paths count as this site's
    return LINK_PROTOCOLS.includes(new URL(href, document.baseURI).protocol)
  } catch {
    return false
  }
}

/**
 * Build the anchor for a link field from its value (`<a href="..." target="...">text</a>`).
 * The value is only read, never put into the page as markup: the new anchor gets the
 * link's address, target, rel, title and text, and nothing else. Returns null if the value
 * is not a single link.
 */
const buildLink = (fieldValue: string): HTMLAnchorElement | null => {
  // parsed into a separate, inert document: nothing in it loads or runs
  const parsed = new DOMParser().parseFromString(fieldValue, "text/html")
  const source = parsed.body.firstElementChild
  if (
    !source ||
    source.tagName !== "A" ||
    parsed.body.children.length !== 1 ||
    parsed.head.children.length !== 0
  ) {
    return null
  }

  const link = document.createElement("a")

  const href = source.getAttribute("href")
  if (href !== null && isAllowedLinkHref(href)) {
    link.setAttribute("href", href)
  }

  LINK_ATTRIBUTES.forEach((name) => {
    const value = source.getAttribute(name)
    if (value !== null) link.setAttribute(name, value)
  })

  link.textContent = source.textContent
  return link
}

/**
 * Apply a content item to a component
 */
export const applyContentItem = (contentItem: any) => {
  // include nested list items (keyed by their own contentID via
  // data-agility-nested-listitem, since they have no per-instance container of their
  // own to carry data-agility-component) so a save made to one of them still
  // live-updates the preview.
  const components = document.querySelectorAll(
    "[data-agility-component], [data-agility-nested-listitem]"
  )
  components.forEach((component) => {
    const contentID = parseInt(
      component.getAttribute("data-agility-component") ||
        component.getAttribute("data-agility-nested-listitem") ||
        ""
    )
    if (contentID !== contentItem.contentID) return

    //now find all the fields within this component...
    component.querySelectorAll("[data-agility-field]").forEach((field) => {
      // querySelectorAll traverses the whole subtree, so a nested list item's own
      // fields match here too - skip any field whose nearest enclosing
      // component/list-item boundary isn't this element (relevant for a list item
      // nested inside another list item's own list).
      if (field.closest("[data-agility-component], [data-agility-nested-listitem]") !== component) return

      // don't overwrite a field the user is typing in on the page: it would move the caret
      if (field.classList.contains("agility-inline-editing")) return

      const fieldName = field.getAttribute("data-agility-field") || ""

      //find the field in the content item...
      const fieldNameInContentItem = Object.keys(contentItem.values).find(
        (key) => key.toLowerCase() === fieldName.toLowerCase()
      )
      const fieldValue = contentItem.values[fieldNameInContentItem || ""]

      // get the agility field button
      const fieldEditButton = field.querySelector(".agility-field-edit")

      //apply the field value to the field...
      if (typeof fieldValue === "string") {
        if (field.hasAttribute("data-agility-html")) {
          //*** html field: the site marked this field as markup, whatever it starts with
          field.innerHTML = fieldValue
        } else if (
          fieldValue &&
          fieldValue.startsWith("<a ") &&
          fieldValue.endsWith("</a>")
        ) {
          //*** link field
          const link = buildLink(fieldValue)
          if (link) {
            field.textContent = ""
            field.appendChild(link)
          } else {
            // not a single link after all: show it as text
            field.textContent = fieldValue
          }
        } else {
          //*** regular field...
          field.textContent = fieldValue
        }

        if (!fieldEditButton) {
          console.warn("No edit button found for field", fieldName)
          return
        }

        // make sure to add the edit button back
        field.appendChild(fieldEditButton)
      } else if (fieldValue.url) {
        //***  image field
        const img = field.querySelector(
          "img:not(.agility-field-edit img)"
        ) as HTMLImageElement

        if (img && img.src) {
          // update the srcset for the picture source elements
          field.querySelectorAll("source").forEach((source) => {
            const oldSrc = source.srcset
            const oldSrcParts = oldSrc.split("?")
            const newSrc = fieldValue.url + "?" + oldSrcParts[1]
            source.srcset = newSrc
          })

          //try to match the current image src to the new one...
          const currentSrc = img.src
          const currentSrcParts = currentSrc.split("?")
          const newSrc = fieldValue.url + "?" + currentSrcParts[1]

          img.loading = "eager"
          img.alt = fieldValue.label
          img.src = newSrc
        }
      } else {
        console.log(
          "%cWeb Studio SDK\n Cannot apply field value of field",
          "font-weight: bold",
          fieldName,
          "value: ",
          fieldValue
        )
      }
    })
  })
}
