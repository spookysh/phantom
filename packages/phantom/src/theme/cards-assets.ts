/**
 * Ghost 6.x-compatible Koenig Card Stylesheet (`/public/cards.min.css`)
 * and lightweight interactive runtime (`/public/cards.min.js`).
 *
 * Automatically linked via `{{ghost_head}}` when a theme's `package.json`
 * enables `config.card_assets` (enabled by default unless `card_assets: false`).
 */

export const GHOST_CARDS_CSS = `/* Spooky Phantom Koenig Cards CSS (Ghost 6.x compatible) */
.kg-width-wide{position:relative;width:100%}
.kg-width-full{position:relative;width:100%}
.kg-image-card{margin:0 0 1.5em}
.kg-image-card .kg-image{display:block;max-width:100%;height:auto;margin:0 auto}
.kg-image-card figcaption,.kg-gallery-card figcaption,.kg-embed-card figcaption,.kg-video-card figcaption{margin-top:.75em;font-size:.85em;line-height:1.5;text-align:center;opacity:.75}
.kg-embed-card{display:flex;flex-direction:column;align-items:center;width:100%;margin:0 0 1.5em}
.kg-embed-card iframe{max-width:100%}

/* Gallery Card */
.kg-gallery-card{margin:0 0 1.5em}
.kg-gallery-container{display:flex;flex-direction:column;max-width:1040px;width:100%;margin:0 auto}
.kg-gallery-row{display:flex;flex-direction:row;justify-content:center}
.kg-gallery-image{flex:1 1 0%}
.kg-gallery-image img{display:block;margin:0;width:100%;height:100%;object-fit:cover}
.kg-gallery-row:not(:first-of-type){margin:.75em 0 0}
.kg-gallery-image:not(:first-of-type){margin:0 0 0 .75em}

/* Bookmark Card */
.kg-bookmark-card{width:100%;margin:0 0 1.5em}
.kg-bookmark-card a.kg-bookmark-container,.kg-bookmark-card a.kg-bookmark-container:hover{display:flex;flex-direction:row;text-decoration:none;border-radius:4px;border:1px solid rgba(124,139,154,.25);overflow:hidden;color:inherit;background:transparent;box-shadow:none}
.kg-bookmark-content{display:flex;flex-direction:column;flex-grow:1;flex-basis:100%;align-items:flex-start;justify-content:flex-start;padding:20px;overflow:hidden}
.kg-bookmark-title{font-size:.95em;line-height:1.45;font-weight:600;margin:0}
.kg-bookmark-description{display:-webkit-box;font-size:.85em;line-height:1.5;margin-top:6px;max-height:44px;overflow:hidden;opacity:.72;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.kg-bookmark-metadata{display:flex;align-items:center;margin-top:18px;width:100%;font-size:.8em;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.kg-bookmark-icon{width:20px;height:20px;min-width:20px;margin-right:8px;object-fit:contain;border-radius:2px}
.kg-bookmark-author,.kg-bookmark-publisher{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.kg-bookmark-author:after{content:"•";margin:0 6px}
.kg-bookmark-author:last-child:after{content:"";margin:0}
.kg-bookmark-publisher{opacity:.72}
.kg-bookmark-thumbnail{position:relative;flex-grow:1;min-width:33%;max-width:33%}
.kg-bookmark-thumbnail img{position:absolute;top:0;left:0;width:100%;height:100%;object-fit:cover;margin:0;border-radius:0}
@media (max-width:600px){.kg-bookmark-card a.kg-bookmark-container{flex-direction:column-reverse}.kg-bookmark-thumbnail{min-width:100%;max-width:100%;min-height:160px}}

/* Callout Card */
.kg-callout-card{display:flex;padding:1.2em 1.6em;border-radius:5px;margin:0 0 1.5em;line-height:1.6}
.kg-callout-card .kg-callout-emoji{padding-right:.8em;line-height:1.25em;font-size:1.15em;flex-shrink:0}
.kg-callout-card .kg-callout-text{flex:1;min-width:0}
.kg-callout-card-grey{background:rgba(124,139,154,.13)}
.kg-callout-card-white{background:transparent;box-shadow:inset 0 0 0 1px rgba(124,139,154,.25)}
.kg-callout-card-blue{background:rgba(33,172,232,.12)}
.kg-callout-card-green{background:rgba(52,183,67,.12)}
.kg-callout-card-yellow{background:rgba(240,165,15,.13)}
.kg-callout-card-red{background:rgba(209,46,46,.11)}
.kg-callout-card-pink{background:rgba(225,71,174,.11)}
.kg-callout-card-purple{background:rgba(135,85,236,.12)}
.kg-callout-card-accent{background:var(--ghost-accent-color,#15171a);color:#fff}
.kg-callout-card-accent a{color:#fff;text-decoration:underline}

/* Toggle Card */
.kg-toggle-card{background:transparent;box-shadow:inset 0 0 0 1px rgba(124,139,154,.25);border-radius:5px;padding:1.2em 1.4em;margin:0 0 1.5em}
.kg-toggle-card+.kg-toggle-card{margin-top:-.75em}
.kg-toggle-heading{cursor:pointer;display:flex;justify-content:space-between;align-items:flex-start;gap:12px}
.kg-toggle-card h4.kg-toggle-heading-text,.kg-toggle-heading-text{font-size:1.05em;font-weight:700;line-height:1.35;margin:0}
.kg-toggle-card-icon{height:24px;width:24px;display:flex;justify-content:center;align-items:center;margin:0;padding:0;background:none;border:0;color:inherit;cursor:pointer;flex-shrink:0}
.kg-toggle-card-icon svg{width:14px;height:14px;color:rgba(124,139,154,.7);transition:transform .2s ease}
.kg-toggle-card[data-kg-toggle-state="open"] .kg-toggle-card-icon svg{transform:rotate(-180deg)}
.kg-toggle-content{overflow:hidden;margin-top:.8em;transition:opacity .2s ease}
.kg-toggle-content p:first-child{margin-top:0}
.kg-toggle-content p:last-child{margin-bottom:0}
.kg-toggle-card[data-kg-toggle-state="close"] .kg-toggle-content{height:0;overflow:hidden;margin-top:0;opacity:0}

/* Button Card */
.kg-button-card{display:flex;position:relative;justify-content:center;align-items:center;width:100%;margin:0 0 1.5em}
.kg-button-card.kg-align-left{justify-content:flex-start}
.kg-button-card.kg-align-center{justify-content:center}
.kg-button-card a.kg-btn{display:inline-flex;position:static;align-items:center;justify-content:center;padding:0 1.25em;height:2.5em;line-height:1;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Oxygen,Ubuntu,Cantarell,"Helvetica Neue",sans-serif;font-size:.95em;font-weight:600;text-decoration:none;border-radius:5px;transition:opacity .2s ease;box-shadow:none}
.kg-button-card a.kg-btn:hover{opacity:.88}
.kg-button-card a.kg-btn-accent{background-color:var(--ghost-accent-color,#15171a);color:#fff}

/* Header Card */
.kg-header-card{padding:6em 3em;min-height:40vh;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;margin:0 0 1.5em;position:relative;overflow:hidden;border-radius:4px}
.kg-header-card.kg-size-small{padding:3.5em 2.5em;min-height:24vh}
.kg-header-card.kg-size-large{padding:8em 3.5em;min-height:56vh}
.kg-header-card.kg-align-left{text-align:left;align-items:flex-start}
.kg-header-card.kg-style-dark{background:#15171a;color:#fff}
.kg-header-card.kg-style-light{background:#fafafa;color:#15171a}
.kg-header-card.kg-style-accent{background:var(--ghost-accent-color,#15171a);color:#fff}
.kg-header-card.kg-style-image{background-color:#15171a;background-size:cover;background-position:center;color:#fff}
.kg-header-card-content{position:relative;z-index:2;max-width:740px;width:100%}
.kg-header-card-text{position:relative;z-index:2;display:flex;flex-direction:column;gap:.75em}
.kg-header-card h2.kg-header-card-header,.kg-header-card-heading{font-size:2.4em;font-weight:700;line-height:1.15;margin:0;color:inherit}
.kg-header-card h3.kg-header-card-subheader,.kg-header-card-subheading{font-size:1.15em;font-weight:400;line-height:1.45;margin:.5em 0 0;opacity:.88;color:inherit}
.kg-header-card a.kg-header-card-button{display:inline-flex;align-items:center;justify-content:center;margin-top:1.25em;padding:.7em 1.4em;border-radius:4px;font-weight:600;text-decoration:none;background:#fff;color:#15171a}
.kg-header-card.kg-style-light a.kg-header-card-button{background:var(--ghost-accent-color,#15171a);color:#fff}
.kg-header-card.kg-v2.kg-layout-split{padding:0;min-height:auto}
.kg-header-card.kg-v2 .kg-header-card-content{display:grid;grid-template-columns:1fr;max-width:100%}
.kg-header-card.kg-v2.kg-layout-split .kg-header-card-content{grid-template-columns:1fr 1fr;align-items:stretch}
.kg-header-card.kg-v2.kg-layout-split .kg-header-card-text{padding:3em;justify-content:center}
.kg-header-card.kg-v2 .kg-header-card-image img{width:100%;height:100%;object-fit:cover;display:block;margin:0}
.kg-header-card img.kg-header-card-image{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:0;opacity:.45}

/* Signup Card */
.kg-signup-card{position:relative;margin:0 0 1.5em;border-radius:5px;overflow:hidden}
.kg-signup-card-content{position:relative;display:grid;grid-template-columns:1fr;z-index:2}
.kg-signup-card.kg-layout-split .kg-signup-card-content{grid-template-columns:1fr 1fr}
.kg-signup-card-text{padding:3em 2.5em;display:flex;flex-direction:column;justify-content:center;align-items:flex-start}
.kg-signup-card-text.kg-align-center{align-items:center;text-align:center}
.kg-signup-card h2.kg-signup-card-heading{margin:0;font-size:1.9em;font-weight:700;line-height:1.2}
.kg-signup-card h3.kg-signup-card-subheading{margin:.5em 0 0;font-size:1.05em;font-weight:400;line-height:1.45;opacity:.85}
.kg-signup-card-form{width:100%;max-width:480px;margin-top:1.4em}
.kg-signup-card-fields{display:flex;background:#fff;border:1px solid rgba(124,139,154,.3);border-radius:4px;padding:3px;overflow:hidden}
.kg-signup-card-input{flex:1;min-width:0;border:0;background:transparent;padding:.65em .9em;font-size:.95em;color:#15171a;outline:none}
.kg-signup-card-button{flex-shrink:0;border:0;border-radius:3px;padding:.65em 1.25em;font-size:.9em;font-weight:600;cursor:pointer;background:var(--ghost-accent-color,#15171a);color:#fff}
.kg-signup-card-disclaimer{margin:.75em 0 0;font-size:.82em;opacity:.7}
.kg-signup-card-success,.kg-signup-card-error,.kg-signup-card-button-loading{display:none}
.kg-signup-card-image{width:100%;height:100%;object-fit:cover;display:block}

/* Product Card */
.kg-product-card{display:flex;flex-direction:column;align-items:center;width:100%;margin:0 0 1.5em}
.kg-product-card-container{display:grid;grid-template-columns:auto min-content;align-items:center;grid-row-gap:16px;background:transparent;max-width:550px;width:100%;padding:20px;border-radius:5px;box-shadow:inset 0 0 0 1px rgba(124,139,154,.25)}
.kg-product-card-image{grid-column:1 / 3;justify-self:center;max-width:100%;height:auto;border-radius:3px}
.kg-product-card-title-container{grid-column:1 / 2}
.kg-product-card h4.kg-product-card-title{margin:0;font-size:1.3em;font-weight:700;line-height:1.25}
.kg-product-card-rating{display:flex;align-items:center;grid-column:2 / 3;align-self:start;justify-self:end;padding-left:12px}
.kg-product-card-rating-star{height:20px;width:20px;display:inline-flex;align-items:center;justify-content:center}
.kg-product-card-rating-star svg{width:16px;height:16px;fill:currentColor;opacity:.25}
.kg-product-card-rating-star.kg-product-card-rating-active svg{opacity:1}
.kg-product-card-description{grid-column:1 / 3;font-size:.92em;line-height:1.55;opacity:.8}
.kg-product-card-description p{margin:0}
.kg-product-card a.kg-product-card-button{grid-column:1 / 3;display:flex;align-items:center;justify-content:center;height:2.6em;width:100%;padding:0 1.2em;border-radius:4px;font-size:.95em;font-weight:600;text-decoration:none;background:var(--ghost-accent-color,#15171a);color:#fff}

/* File Card */
.kg-file-card{display:flex;flex-direction:column;margin:0 0 1.5em}
.kg-file-card a.kg-file-card-container{display:flex;align-items:stretch;justify-content:space-between;color:inherit;padding:10px 12px;min-height:84px;border:1px solid rgba(124,139,154,.25);border-radius:5px;text-decoration:none;gap:12px;box-shadow:none}
.kg-file-card-contents{display:flex;flex-direction:column;justify-content:space-between;margin:2px 4px;min-width:0;flex:1}
.kg-file-card-title{font-size:1.05em;font-weight:700;line-height:1.3}
.kg-file-card-caption{font-size:.88em;line-height:1.4;opacity:.75;margin-top:4px}
.kg-file-card-metadata{display:inline-flex;align-items:center;gap:6px;font-size:.8em;margin-top:8px;opacity:.65}
.kg-file-card-filesize:before{content:"•";margin-right:6px}
.kg-file-card-icon{position:relative;display:flex;align-items:center;justify-content:center;width:64px;min-width:64px;background:rgba(124,139,154,.1);border-radius:3px}
.kg-file-card-icon svg{width:24px;height:24px;color:var(--ghost-accent-color,#15171a)}

/* Audio Card */
.kg-audio-card{display:flex;width:100%;min-height:96px;border-radius:4px;box-shadow:inset 0 0 0 1px rgba(124,139,154,.25);margin:0 0 1.5em;overflow:hidden}
.kg-audio-thumbnail{display:flex;justify-content:center;align-items:center;width:84px;min-width:84px;margin:8px;background:rgba(124,139,154,.12);border-radius:3px;object-fit:cover}
.kg-audio-thumbnail.placeholder{background:var(--ghost-accent-color,#15171a);color:#fff}
.kg-audio-thumbnail.placeholder svg{width:24px;height:24px;fill:#fff}
.kg-audio-player-container{position:relative;display:flex;flex-direction:column;justify-content:space-between;width:100%;padding:10px 14px 10px 8px}
.kg-audio-title{font-size:1.05em;font-weight:700;line-height:1.3;margin:0}
.kg-audio-player{display:flex;align-items:center;gap:8px;margin-top:8px}
.kg-audio-play-icon,.kg-audio-pause-icon,.kg-audio-mute-icon,.kg-audio-unmute-icon,.kg-audio-playback-rate{background:none;border:0;padding:4px;cursor:pointer;color:inherit;display:inline-flex;align-items:center;justify-content:center}
.kg-audio-play-icon svg,.kg-audio-pause-icon svg,.kg-audio-mute-icon svg,.kg-audio-unmute-icon svg{width:14px;height:14px;fill:currentColor}
.kg-audio-hide{display:none!important}
.kg-audio-time{font-size:.8em;opacity:.7;white-space:nowrap}
.kg-audio-seek-slider{flex:1;min-width:60px}
.kg-audio-volume-slider{width:56px}

/* Video Card */
.kg-video-card{position:relative;width:100%;margin:0 0 1.5em}
.kg-video-container{position:relative;display:flex;flex-direction:column;align-items:center;background:#000;overflow:hidden;border-radius:4px}
.kg-video-container video{display:block;max-width:100%;width:100%;height:auto}
.kg-video-overlay{position:absolute;inset:0;display:flex;justify-content:center;align-items:center;background:linear-gradient(rgba(0,0,0,.05),rgba(0,0,0,.35));transition:opacity .2s ease}
.kg-video-large-play-icon{display:flex;justify-content:center;align-items:center;width:68px;height:68px;border:0;border-radius:50%;background:rgba(0,0,0,.55);color:#fff;cursor:pointer}
.kg-video-large-play-icon svg{width:22px;height:22px;fill:#fff;margin-left:3px}
.kg-video-player-container{position:absolute;bottom:0;left:0;right:0;padding:8px 12px;background:linear-gradient(transparent,rgba(0,0,0,.65));color:#fff}
.kg-video-player{display:flex;align-items:center;gap:8px}
.kg-video-play-icon,.kg-video-pause-icon,.kg-video-mute-icon,.kg-video-unmute-icon,.kg-video-playback-rate{background:none;border:0;padding:4px;color:#fff;cursor:pointer;display:inline-flex;align-items:center}
.kg-video-play-icon svg,.kg-video-pause-icon svg,.kg-video-mute-icon svg,.kg-video-unmute-icon svg{width:14px;height:14px;fill:#fff}
.kg-video-seek-slider{flex:1}
.kg-video-volume-slider{width:56px}
.kg-video-time{font-size:.8em;white-space:nowrap}
.kg-video-hide,.kg-video-hide-animated{display:none!important}

/* Blockquote alt */
.kg-blockquote-alt{font-size:1.35em;font-style:italic;line-height:1.6;text-align:center;padding:1em 2em;border:0}
`

export const GHOST_CARDS_JS = `/* Spooky Phantom Koenig Cards Runtime (Ghost 6.x compatible) */
(function(){
  function initGalleries(){
    var imgs=document.querySelectorAll('.kg-gallery-image img');
    for(var i=0;i<imgs.length;i++){
      var img=imgs[i];
      var container=img.closest('.kg-gallery-image');
      if(!container)continue;
      var w=Number(img.getAttribute('width'))||img.naturalWidth||1;
      var h=Number(img.getAttribute('height'))||img.naturalHeight||1;
      if(w>0&&h>0){container.style.flex=(w/h)+' 1 0%';}
    }
  }
  function initToggles(){
    var headings=document.querySelectorAll('.kg-toggle-heading');
    for(var i=0;i<headings.length;i++){
      headings[i].addEventListener('click',function(){
        var card=this.closest('.kg-toggle-card');
        if(!card)return;
        var isOpen=card.getAttribute('data-kg-toggle-state')==='open';
        card.setAttribute('data-kg-toggle-state',isOpen?'close':'open');
      });
    }
  }
  function initVideos(){
    var cards=document.querySelectorAll('.kg-video-card');
    for(var i=0;i<cards.length;i++){
      (function(card){
        var video=card.querySelector('video');
        var overlay=card.querySelector('.kg-video-overlay');
        var bigPlay=card.querySelector('.kg-video-large-play-icon');
        var playBtn=card.querySelector('.kg-video-play-icon');
        var pauseBtn=card.querySelector('.kg-video-pause-icon');
        if(!video)return;
        function sync(){
          var paused=video.paused;
          if(overlay)overlay.style.opacity=paused?'1':'0';
          if(overlay)overlay.style.pointerEvents=paused?'auto':'none';
          if(playBtn)playBtn.classList.toggle('kg-video-hide',!paused);
          if(pauseBtn)pauseBtn.classList.toggle('kg-video-hide',paused);
        }
        function toggle(){if(video.paused)video.play().catch(function(){});else video.pause();}
        if(bigPlay)bigPlay.addEventListener('click',toggle);
        if(playBtn)playBtn.addEventListener('click',toggle);
        if(pauseBtn)pauseBtn.addEventListener('click',toggle);
        video.addEventListener('play',sync);
        video.addEventListener('pause',sync);
      })(cards[i]);
    }
  }
  function initAudios(){
    var cards=document.querySelectorAll('.kg-audio-card');
    for(var i=0;i<cards.length;i++){
      (function(card){
        var audio=card.querySelector('audio');
        var playBtn=card.querySelector('.kg-audio-play-icon');
        var pauseBtn=card.querySelector('.kg-audio-pause-icon');
        if(!audio)return;
        function sync(){
          var paused=audio.paused;
          if(playBtn)playBtn.classList.toggle('kg-audio-hide',!paused);
          if(pauseBtn)pauseBtn.classList.toggle('kg-audio-hide',paused);
        }
        function toggle(){if(audio.paused)audio.play().catch(function(){});else audio.pause();}
        if(playBtn)playBtn.addEventListener('click',toggle);
        if(pauseBtn)pauseBtn.addEventListener('click',toggle);
        audio.addEventListener('play',sync);
        audio.addEventListener('pause',sync);
      })(cards[i]);
    }
  }
  function boot(){initGalleries();initToggles();initVideos();initAudios();}
  if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',boot);}else{boot();}
})();
`
