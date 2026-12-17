/**
 * CST3144 - After School Lessons - Vue.js front-end
 *
 * Talks to the Express.js REST API with fetch():
 *   GET  /lessons         - load all lessons
 *   GET  /search?q=...    - search as you type (search runs on the back-end)
 *   POST /orders          - save the order at checkout
 *   PUT  /lessons/:id     - update the number of spaces after the order
 */

// When the page is opened locally it uses the local server; on GitHub Pages it uses Render.
// >>> Replace the Render address below with your own service URL. <<<
const RENDER_API_URL = 'https://YOUR-SERVICE.onrender.com';
const isLocal = ['localhost', '127.0.0.1', ''].includes(window.location.hostname);
const API_BASE = isLocal ? 'http://localhost:3000' : RENDER_API_URL;

const NAME_PATTERN = /^[A-Za-z ]+$/; // letters (and spaces between names) only
const PHONE_PATTERN = /^[0-9]+$/; // numbers only

const app = Vue.createApp({
  data() {
    return {
      siteName: 'After School Hub',
      lessons: [], // lessons on screen: all of them, or the search results
      lessonCatalog: {}, // every lesson by _id, used by the cart and for the PUT request
      cart: [], // one entry (a lesson _id) per space added to the cart
      showCart: false,

      searchTerm: '',
      searchTimer: null,
      searching: false,
      sortBy: 'subject',
      sortOrder: 'asc',
      sortOptions: [
        { value: 'subject', label: 'Subject' },
        { value: 'price', label: 'Price' },
        { value: 'spaces', label: 'Spaces' },
      ],

      loading: true,
      errorMessage: '',
      brokenImages: {},

      checkoutName: '',
      checkoutPhone: '',
      submitting: false,
      orderConfirmation: '',
    };
  },

  computed: {
    // Lessons sorted by the chosen attribute, ascending or descending
    sortedLessons() {
      const direction = this.sortOrder === 'asc' ? 1 : -1;
      const valueOf = (lesson) =>
        this.sortBy === 'spaces' ? this.availableSpaces(lesson) : lesson[this.sortBy];

      return [...this.lessons].sort((a, b) => {
        const x = valueOf(a);
        const y = valueOf(b);
        if (typeof x === 'string' && typeof y === 'string') {
          return x.localeCompare(y) * direction;
        }
        return (x - y) * direction;
      });
    },

    cartCount() {
      return this.cart.length;
    },

    // Groups the cart by lesson: [{ lesson, quantity }]
    cartItems() {
      const quantities = {};
      this.cart.forEach((id) => {
        quantities[id] = (quantities[id] || 0) + 1;
      });
      return Object.keys(quantities)
        .filter((id) => this.lessonCatalog[id])
        .map((id) => ({ lesson: this.lessonCatalog[id], quantity: quantities[id] }));
    },

    cartTotal() {
      return this.cartItems.reduce((sum, item) => sum + item.lesson.price * item.quantity, 0);
    },

    // The cart button works once something is in the cart; on the cart page it always goes back
    canToggleCart() {
      return this.showCart || this.cart.length > 0;
    },

    isNameValid() {
      return NAME_PATTERN.test(this.checkoutName.trim());
    },

    isPhoneValid() {
      return PHONE_PATTERN.test(this.checkoutPhone.trim());
    },

    canCheckout() {
      return this.cart.length > 0 && this.isNameValid && this.isPhoneValid && !this.submitting;
    },
  },

  watch: {
    // Search as you type: wait until the user pauses for 300 ms, then ask the server
    searchTerm() {
      clearTimeout(this.searchTimer);
      this.searchTimer = setTimeout(this.searchLessons, 300);
    },
  },

  methods: {
    // GET /lessons
    async fetchLessons() {
      this.errorMessage = '';
      try {
        const response = await fetch(`${API_BASE}/lessons`);
        if (!response.ok) throw new Error(`server responded with ${response.status}`);
        const lessons = await response.json();

        this.lessonCatalog = {};
        lessons.forEach((lesson) => {
          this.lessonCatalog[lesson._id] = lesson;
        });

        if (this.searchTerm.trim()) await this.searchLessons();
        else this.lessons = lessons;
      } catch (err) {
        this.errorMessage = `Could not load lessons (${err.message}). Check that the API is running.`;
      } finally {
        this.loading = false;
      }
    },

    // GET /search?q=...
    async searchLessons() {
      const term = this.searchTerm.trim();
      if (!term) {
        this.lessons = Object.values(this.lessonCatalog);
        return;
      }

      this.searching = true;
      try {
        const response = await fetch(`${API_BASE}/search?q=${encodeURIComponent(term)}`);
        if (!response.ok) throw new Error(`server responded with ${response.status}`);
        const results = await response.json();

        // Ignore the answer if the user has typed something else in the meantime
        if (term === this.searchTerm.trim()) {
          this.lessons = results;
          this.errorMessage = '';
        }
      } catch (err) {
        this.errorMessage = `Search failed (${err.message}).`;
      } finally {
        this.searching = false;
      }
    },

    // Spaces left = spaces stored in the database - spaces already in the cart
    availableSpaces(lesson) {
      return lesson.spaces - this.quantityInCart(lesson._id);
    },

    quantityInCart(lessonId) {
      return this.cart.filter((id) => id === lessonId).length;
    },

    // Adding a lesson takes one space away (the displayed spaces go down by 1)
    addToCart(lesson) {
      if (this.availableSpaces(lesson) > 0) {
        this.cart.push(lesson._id);
        this.orderConfirmation = '';
      }
    },

    // Removing a lesson gives the space back to the lesson list
    removeFromCart(lessonId) {
      const index = this.cart.indexOf(lessonId);
      if (index !== -1) this.cart.splice(index, 1);
    },

    toggleCart() {
      this.showCart = !this.showCart;
    },

    imageUrl(lesson) {
      return `${API_BASE}/images/${encodeURIComponent(lesson.image)}`;
    },

    // If the server returns an error for the image, show a Font Awesome icon instead
    onImageError(lesson) {
      this.brokenImages[lesson._id] = true;
    },

    formatPrice(value) {
      return `AED ${value}`;
    },

    async readJson(response) {
      try {
        return await response.json();
      } catch {
        return {};
      }
    },

    // Checkout: POST the order, then PUT the new number of spaces for each lesson
    async checkout() {
      if (!this.canCheckout) return;

      this.submitting = true;
      this.errorMessage = '';
      const name = this.checkoutName.trim();
      const items = this.cartItems;
      const totalSpaces = this.cart.length;

      try {
        // 1. POST /orders
        const orderResponse = await fetch(`${API_BASE}/orders`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name,
            phone: this.checkoutPhone.trim(),
            lessons: items.map((item) => ({ lessonId: item.lesson._id, spaces: item.quantity })),
          }),
        });
        const orderResult = await this.readJson(orderResponse);
        if (!orderResponse.ok) {
          const details = orderResult.details ? `: ${orderResult.details.join('; ')}` : '';
          throw new Error(`${orderResult.error || 'order was not saved'}${details}`);
        }

        // 2. PUT /lessons/:id for every lesson in the order
        await Promise.all(items.map(async (item) => {
          const response = await fetch(`${API_BASE}/lessons/${item.lesson._id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ spaces: item.lesson.spaces - item.quantity }),
          });
          if (!response.ok) {
            const result = await this.readJson(response);
            throw new Error(result.error || `could not update ${item.lesson.subject}`);
          }
        }));

        this.orderConfirmation =
          `Thank you, ${name}! Your order for ${totalSpaces} space${totalSpaces === 1 ? '' : 's'} has been submitted.`;
        this.cart = [];
        this.checkoutName = '';
        this.checkoutPhone = '';
        await this.fetchLessons(); // reload the new spaces from the database
      } catch (err) {
        this.errorMessage = `Checkout failed: ${err.message}`;
      } finally {
        this.submitting = false;
      }
    },
  },

  mounted() {
    this.fetchLessons();
  },
});

app.mount('#app');
