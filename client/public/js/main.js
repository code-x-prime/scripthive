// ScriptHive Publication — Main JS
/* 
   BACKEND CONFIGURATION:
   This website now uses a Python/Flask backend for automated emails.
   Ensure the backend server is running (default: http://localhost:5000).
*/
const backendConfig = {
  // Automatically detect if we are running locally or in production
  baseUrl: (() => {
    const host = window.location.hostname;
    const protocol = window.location.protocol;

    // Use current origin for local development with Node.js
    if (host === 'localhost' || host === '127.0.0.1' || protocol === 'file:' || host === '') {
      return ''; // empty string means it will hit the local express server directly (e.g. /contact)
    }
    // Production URL
    return 'https://scripthive.org';
  })(),
  endpoints: {
    contact: '/contact'
  }
};

document.addEventListener('DOMContentLoaded', function () {

  // (EmailJS Init Removed - Now using Python Backend)

  /* ---- Sticky Header ---- */
  const header = document.getElementById('main-header');
  if (header) {
    const onScroll = () => header.classList.toggle('scrolled', window.scrollY > 20);
    window.addEventListener('scroll', onScroll, { passive: true });
  }

  /* ---- Mobile Menu ---- */
  const toggle = document.getElementById('menu-toggle');
  const nav = document.querySelector('.main-nav');
  if (toggle && nav) {
    toggle.addEventListener('click', () => {
      toggle.classList.toggle('open');
      nav.classList.toggle('open');
    });
    nav.querySelectorAll('a').forEach(link => {
      link.addEventListener('click', () => {
        toggle.classList.remove('open');
        nav.classList.remove('open');
      });
    });
    // Mobile dropdown tap
    nav.querySelectorAll('.nav-dropdown > a').forEach(a => {
      a.addEventListener('click', e => {
        if (window.innerWidth <= 768) {
          e.preventDefault();
          a.parentElement.classList.toggle('open');
        }
      });
    });
  }

  /* ---- Active Nav Link ---- */
  const currentFile = window.location.pathname.split('/').pop() || 'index.html';
  document.querySelectorAll('.main-nav a').forEach(link => {
    const href = link.getAttribute('href') || '';
    const linkFile = href.split('/').pop();
    if (linkFile === currentFile && currentFile !== '') {
      link.classList.add('active');
    }
  });

  /* ---- Journal Tabs ---- */
  const tabs = document.querySelectorAll('.journal-tab');
  const panels = document.querySelectorAll('.journal-section');
  if (tabs.length) {
    tabs.forEach(tab => {
      tab.addEventListener('click', () => {
        const target = tab.dataset.tab;
        tabs.forEach(t => t.classList.remove('active'));
        panels.forEach(p => p.classList.remove('active'));
        tab.classList.add('active');
        const panel = document.getElementById(target);
        if (panel) {
          panel.classList.add('active');
          // Smooth scroll to tabs bar
          document.querySelector('.journal-tabs')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      });
    });
  }

  /* ---- Archive Accordions ---- */
  document.querySelectorAll('.archive-journal-header').forEach(hdr => {
    hdr.addEventListener('click', () => {
      hdr.classList.toggle('open');
      const body = hdr.nextElementSibling;
      if (body) body.classList.toggle('open');
    });
  });

  /* ---- Intersection Observer — Fade Up ---- */
  const fadeEls = document.querySelectorAll('.fade-up');
  if ('IntersectionObserver' in window && fadeEls.length) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry, i) => {
        if (entry.isIntersecting) {
          setTimeout(() => entry.target.classList.add('visible'), i * 75);
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.1, rootMargin: '0px 0px -48px 0px' });
    fadeEls.forEach(el => io.observe(el));
  } else {
    fadeEls.forEach(el => el.classList.add('visible'));
  }

  /* ---- Contact Form ---- */
  const contactForm = document.getElementById('contact-form');
  if (contactForm) {
    contactForm.addEventListener('submit', function (e) {
      e.preventDefault();

      const btn = this.querySelector('[type="submit"]');
      const originalText = btn.innerHTML;

      btn.innerHTML = '<span class="spinner"></span> Sending...';
      btn.classList.add('btn-loading');
      btn.disabled = true;

      // Prepare Form Data
      const formData = new FormData(this);

      // Send to Python Backend
      fetch(`${backendConfig.baseUrl}${backendConfig.endpoints.contact}`, {
        method: 'POST',
        body: formData
      })
        .then(response => response.json())
        .then(data => {
          if (data.status === 'success') {
            const formContainer = contactForm.parentElement;
            formContainer.innerHTML = `
              <div class="success-screen fade-up" style="text-align:center; padding: 40px 20px;">
                <div class="success-icon" style="font-size:4rem; margin-bottom:20px;">✉️</div>
                <h2 style="font-family:var(--font-heading); color:var(--primary-dark); margin-bottom:12px;">Message Sent Successfully!</h2>
                <p style="color:var(--text-muted); margin-bottom:24px;">Thank you, <strong>${formData.get('name')}</strong>. We have received your query and will get back to you shortly.</p>
                
                <div class="success-details" style="background:var(--bg-soft); border:1px solid var(--border-light); border-radius:var(--radius-lg); padding:20px; margin-bottom:24px; display:inline-block; text-align:left; min-width:280px;">
                  <div class="success-detail-item" style="margin-bottom:12px;">
                    <span class="label" style="display:block; font-size:0.75rem; color:var(--text-muted); text-transform:uppercase; letter-spacing:1px;">Query Reference:</span>
                    <span class="value highlight" style="font-family:monospace; font-size:1.1rem; color:var(--primary); font-weight:700;">${data.query_id}</span>
                  </div>
                  <div class="success-detail-item">
                    <span class="label" style="display:block; font-size:0.75rem; color:var(--text-muted); text-transform:uppercase; letter-spacing:1px;">Timestamp:</span>
                    <span class="value" style="font-size:0.95rem; color:var(--text-light);">${data.timestamp}</span>
                  </div>
                </div>
                
                <p class="success-note" style="font-size:0.9rem; color:var(--text-muted); max-width:400px; margin:0 auto 30px;">A confirmation has been sent to <strong>${formData.get('email')}</strong>. You can also reach us directly via WhatsApp for urgent queries.</p>
                
                <div style="display:flex; gap:12px; justify-content:center; flex-wrap:wrap;">
                  <a href="../index.html" class="btn btn-outline btn-sm">Return to Home</a>
                  <a href="https://wa.me/919899916683" target="_blank" class="btn btn-primary btn-sm" style="background:#25D366; border-color:#25D366; display:inline-flex; align-items:center; gap:8px;">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413z"/></svg>
                    WhatsApp Support
                  </a>
                </div>
              </div>
            `;
            formContainer.scrollIntoView({ behavior: 'smooth', block: 'center' });
          } else {
            alert('Error: ' + data.message);
            btn.innerHTML = originalText;
            btn.classList.remove('btn-loading');
            btn.disabled = false;
          }
        })
        .catch(err => {
          alert('Failed to send message. Please try again or contact us directly via email.');
          console.error(err);
          btn.innerHTML = originalText;
          btn.classList.remove('btn-loading');
          btn.disabled = false;
        });
    });
  }

  /* ---- Sidebar Nav Smooth Scroll ---- */
  document.querySelectorAll('.sidebar-nav a[href^="#"]').forEach(link => {
    link.addEventListener('click', e => {
      e.preventDefault();
      const target = document.querySelector(link.getAttribute('href'));
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        document.querySelectorAll('.sidebar-nav a').forEach(a => a.classList.remove('active'));
        link.classList.add('active');
      }
    });
  });

  /* ---- File Drop Feedback ---- */
  document.querySelectorAll('.file-drop').forEach(drop => {
    const input = drop.querySelector('input[type="file"]');
    const text = drop.querySelector('.file-name');
    if (input && text) {
      input.addEventListener('change', () => {
        const file = input.files[0];
        if (file) text.textContent = file.name;
      });
    }
  });

  /* ---- Services Enhanced Slider ---- */
  const servicesSection = document.getElementById('services');
  if (servicesSection) {
    const track = servicesSection.querySelector('.carousel-track');
    const dotsContainer = servicesSection.querySelector('.carousel-dots');
    const prevBtn = servicesSection.querySelector('.carousel-nav.prev');
    const nextBtn = servicesSection.querySelector('.carousel-nav.next');

    let currentIndex = 0;
    let autoplayInterval;
    const AUTOPLAY_DELAY = 2000; // 2 seconds

    function getItemsPerView() {
      if (window.innerWidth <= 768) return 1;
      if (window.innerWidth <= 1024) return 2;
      return 3;
    }

    function updateCarousel() {
      const items = track.querySelectorAll('.service-card-new');
      const itemsPerView = getItemsPerView();
      const maxIndex = Math.max(0, items.length - itemsPerView);

      if (currentIndex > maxIndex) currentIndex = 0;
      if (currentIndex < 0) currentIndex = maxIndex;

      const cardWidth = items[0].offsetWidth;
      const gap = 24;
      const offset = currentIndex * (cardWidth + gap);

      track.style.transform = `translateX(-${offset}px)`;
      updateDots(items.length, itemsPerView);
    }

    function updateDots(totalItems, itemsPerView) {
      if (!dotsContainer) return;
      const numDots = Math.max(0, totalItems - itemsPerView + 1);
      dotsContainer.innerHTML = '';

      for (let i = 0; i < numDots; i++) {
        const dot = document.createElement('div');
        dot.className = `dot ${i === currentIndex ? 'active' : ''}`;
        dot.addEventListener('click', () => {
          currentIndex = i;
          updateCarousel();
          resetAutoplay(); // Reset timer but keep playing
        });
        dotsContainer.appendChild(dot);
      }
    }

    function resetAutoplay() {
      clearInterval(autoplayInterval);
      startAutoplay();
    }

    function startAutoplay() {
      autoplayInterval = setInterval(() => {
        const items = track.querySelectorAll('.service-card-new');
        const maxIndex = items.length - getItemsPerView();

        if (currentIndex < maxIndex) {
          currentIndex++;
        } else {
          currentIndex = 0;
        }
        updateCarousel();
      }, AUTOPLAY_DELAY);
    }

    // Nav Click Events
    if (prevBtn) {
      prevBtn.addEventListener('click', () => {
        const items = track.querySelectorAll('.service-card-new');
        currentIndex = (currentIndex > 0) ? currentIndex - 1 : items.length - getItemsPerView();
        updateCarousel();
        resetAutoplay();
      });
    }

    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        const items = track.querySelectorAll('.service-card-new');
        const maxIndex = items.length - getItemsPerView();
        currentIndex = (currentIndex < maxIndex) ? currentIndex + 1 : 0;
        updateCarousel();
        resetAutoplay();
      });
    }

    // Initialize
    window.addEventListener('resize', updateCarousel);
    setTimeout(updateCarousel, 300);
    startAutoplay(); // Start immediately
  }

});

