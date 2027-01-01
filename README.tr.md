# Pagepic

Bir web sayfasının tamamının, gördüğünüz bölümün ya da seçtiğiniz alanın görüntüsünü alın. Üzerine işaret koyun, kopyalayın ya da PNG, JPG veya PDF olarak kaydedin. Her şey bilgisayarınızda olur: hesap yok, sunucu yok, takip yok.

**Chrome, Edge, Brave ve diğer Chromium tarayıcılarda (121 ve üstü)** ve **Firefox'ta (140 ve üstü)** çalışır; Windows, macOS ve Linux. Arayüz tarayıcınızın dilini izler, 12 dil vardır.

[English README](README.md)

![Pagepic: bütün sayfa tek görüntüde, yanında üç seçenekli küçük pencere](docs/media/pagepic-tr.webp)

## Neler yapar

| | |
| --- | --- |
| **Tüm sayfa** | Yukarıdan aşağıya kendisi kaydırır ve görüntüleri birleştirir. Ekranda sabit kalan çubuklar bir kez görünür. Bir kutunun içinde kayan sayfaların da tamamını alır. Sayfa eski hâline döner. |
| **Görünen bölüm** | Tam olarak o anda gördüğünüz. |
| **Alan seçme** | Sayfanın üzerinde bir kutu çizin. `Enter` gördüğünüz her şeyi alır, `Esc` vazgeçer. |
| **İşaretleme** | Kırpma, ok, kutu, kalem, vurgu ve yazı. Her işaret taşınır, değiştirilir, silinir; geri alma ve yineleme vardır. |
| **Gizleme** | Kimsenin görmemesi gereken yeri kapatır. Kapatılan yer kopyadan ve dosyadan gerçekten çıkarılır, yalnız bulanıklaştırılmaz. |
| **Kopyalama ve kaydetme** | Tek tıkla kopyalar. PNG, JPG ya da PDF olarak kaydeder: A4 sayfalar, mümkün olduğunda iki satırın arasından bölünür. |

Klavye: `Alt+Shift+P` Pagepic'i açar, `Alt+Shift+1` tüm sayfayı, `Alt+Shift+2` görünen bölümü, `Alt+Shift+3` seçtiğiniz alanı alır (macOS'te `Alt` yerine `Option`). Kısayolları `chrome://extensions/shortcuts` sayfasında değiştirebilirsiniz.

## Bilmeniz gereken sınırlar

- Tarayıcılar bazı sayfaları bütün eklentilere kapatır: kendi ayarları ve eklenti mağazaları. Pagepic orada gördüğünüz kısmın görüntüsünü alır, düzenleyici de neden bütün sayfa olmadığını söyler.
- 60.000 pikselden uzun sayfaların bu noktaya kadar olan bölümü alınır ve düzenleyici bunu bildirir.
- Çok uzun sayfalar PNG ve JPG'de küçültülür, çünkü tarayıcılar tek bir resmin boyunu sınırlar. PDF net kalır.
- Görüntü hazır olana kadar o sekmede kalın: tarayıcı yalnız öndeki sekmenin görüntüsünü alabilir.

## Kurulum

- **Chrome, Brave ve diğer Chromium tarayıcılar:** [Chrome Web Mağazası](https://chromewebstore.google.com/detail/dmoooikanaaakelmcfbkgmnghjoliipp)
- **Edge:** [Edge Eklentileri](https://microsoftedge.microsoft.com/addons/detail/dcpampabimaaflpkfjegkgmnlknfijha)
- **Firefox:** [Firefox Eklentileri](https://addons.mozilla.org/firefox/addon/pagepic-full-page-screenshot/)

Mağaza kullanmadan:

1. [Releases](../../releases) sayfasından tarayıcınıza uygun ZIP dosyasını indirin.
2. **Chrome / Edge / Brave:** `pagepic-chromium-<sürüm>.zip` dosyasını açın, `chrome://extensions` sayfasında **Geliştirici modu**nu açın, **Paketlenmemiş öğe yükle** düğmesine basıp açtığınız klasörü seçin.
3. **Firefox:** `about:debugging#/runtime/this-firefox` sayfasında **Geçici eklenti yükle** düğmesine basın ve `pagepic-firefox-<sürüm>.zip` içindeki `manifest.json` dosyasını seçin. Firefox geçici eklentileri yeniden başlayınca kaldırır.

Gizlilik: [PRIVACY.md](PRIVACY.md) · Lisans: [MIT](LICENSE)
