# Batch Video Dubbing

**Bir klasör dolusu videoyu tek komutla birçok dile dublajla.**

[Kurulum](#kurulum) · [Örnekle dene](#örnekle-dene) · [Kendi videoların](#kendi-videoların) · [Sınırlar](#sınırlar) · [Prompt](PROMPT.md) · [English](README.md)

Çeviriyi ve sesi BytePlus ModelArk üzerindeki **Seed Audio 1.5** yapıyor. Bu proje işin tekrar eden kısmını üstleniyor:

- Her videoyu her dile gönderiyor, bitmesini bekliyor.
- Geçici bir hata olursa kendisi tekrar deniyor.
- Dublajlı videoyu ve altyazıyı indirip dil klasörüne koyuyor.
- Biten işi hatırlıyor, aynı videoyu ikinci kez gönderip para harcamıyor.

BytePlus sponsorluğundaki YouTube videom için hazırladım. Tek bir videon varsa ModelArk sitesinden elle yapmak daha kolay. Bu proje çok sayıda videoyu düzenli olarak çevirenler için.

## Başlamadan bil

| | |
| --- | --- |
| Videodaki konuşma | **İngilizce ya da Çince olmalı.** Türkçe konuşulan videoyu Seed Audio 1.5 şimdilik çevirmiyor. |
| Hedef dil | Türkçe, Almanca, İspanyolca, Fransızca, Japonca ve diğerleri, toplam 30 dil |
| Uzunluk | 4 saniye ile 6 dakika arası |
| Boyut | En fazla 1080p ve 200 MB, mp4 ya da mov |
| Fiyat | Dakikası 0,60 dolar (24 Aralık 2026 liste fiyatı). 30 saniyelik bir video 3 dilde yaklaşık 0,90 dolar. |

## Kurulum

[Node.js](https://nodejs.org) 22.19 veya üstü ve FFmpeg gerekiyor (macOS: `brew install ffmpeg`, Windows: `winget install ffmpeg`).

```sh
git clone https://github.com/YildizDikme/batch-video-dubbing.git
cd batch-video-dubbing
npm install
```

1. ModelArk konsolunda [Model activation](https://ai.byteplus.com/ark/region:ap-southeast-1/openManagement) sayfasından **Dola-Seed-Audio-1.5** modelini aç.
2. [API Key](https://ai.byteplus.com/ark/region:ap-southeast-1/apiKey) sayfasından bir anahtar oluştur.
3. `.env.example` dosyasını `.env` adıyla kopyala, anahtarını içine yapıştır. Bu dosyayı kimseyle paylaşma. Git onu zaten yok sayıyor.

## Örnekle dene

```sh
npm run samples        # üç örnek videoyu indirir (56 MB)
npm run plan           # ne yapılacağını ve fiyatı gösterir, hiçbir şey göndermez
npm run localize       # fiyatı gösterir, onayını sorar, sonra gönderir
```

Önce tek bir işle denemek istersen:

```sh
node localize-batch.js --videos 02_feature_release --languages tr
```

Sonuçlar `deliverables/tr`, `deliverables/de` ve `deliverables/es-MX` klasörlerine iner.

## Kendi videoların

1. **Videoları `media/source` klasörüne koy.**
2. **Aynı dosyaları internette herkesin açabildiği bir adrese de yükle.** ModelArk bilgisayarındaki dosyayı göremiyor, videoyu bu adresten kendisi indiriyor. Ben herkese açık bir GitHub reposu kullandım (GitHub tek dosyada en fazla 100 MB kabul ediyor).
3. **O adresi `batch-manifest.json` içindeki `source.baseUrl` alanına yaz.** GitHub için adres şöyle görünür: `https://raw.githubusercontent.com/KULLANICI/REPO/main`
4. **Klasörün tamamını çalıştır:**

```sh
node localize-batch.js --input media/source
```

Yeni bir video geldiğinde 1. ve 2. adımı yapıp aynı komutu tekrar yaz. Biten videolar korunur, yalnız yeniler gönderilir. Tek bir video için `--input video.mp4` yeter.

> Henüz yayınlamadığın bir videoyu herkese açık bir adrese koyma. Bunun için ModelArk'ın kendi depolama alanı (TOS) var: `"baseUrl": "tos://kova/klasor"`. Ben denediğimde yalnız kurumsal onaylı hesaplara açıktı.

### Dilleri ve özel kelimeleri değiştir

Hepsi `batch-manifest.json` içinde:

- `languages`: hedef diller. Örneğin Fransızca eklemek için listeye `"fr"` yaz.
- `glossary`: çevrilmesini istemediğin ya da belli bir karşılığı olan kelimeler. İki tarafa aynı adı yazarsan ürün adın olduğu gibi kalır.
- `source.language`: videolardaki konuşma dili, `en` ya da `zh`.
- `run.maxCostUsd`: tahmini fiyat bunun üstündeyse hiçbir şey gönderilmez.

## Komutlar

| Komut | Ne yapar |
| --- | --- |
| `npm run plan` | Dosyaları, işleri ve fiyatı gösterir, göndermez |
| `npm run check-inputs` | Aynısı, ayrıca videoların internetten açıldığını kontrol eder |
| `npm run localize` | `batch-manifest.json` içindeki eksik işleri gönderir, önce sorar |
| `npm run verify` | Süre, görüntü, ses seviyesi ve özel adları ölçer |
| `npm run review` | Bütün dilleri yan yana dinleyebileceğin `review/index.html` sayfasını yapar |
| `npm run report` | Süre, kullanım ve liste fiyatı özetini çıkarır |

`node localize-batch.js --help` bütün seçenekleri gösterir. Sorunlu videoları atlayıp devam etmek için `--skip-blocked` var. `--live` **sormadan** gönderir ve ücretlidir.

## Bir şey ters giderse

| Durum | Ne olur |
| --- | --- |
| Sunucu yoğun ya da hata verdi | Artan aralıklarla yeniden dener |
| Bağlantı cevap gelmeden koptu | Kendiliğinden tekrar göndermez, çünkü ücret kesilmiş olabilir. Konsoldan bakıp `--retry-unknown` ile devam edersin |
| İndirme yarım kaldı | Dublaj kaybolmaz, aynı komut 24 saat içinde yalnız dosyaları indirir |
| Anahtar ya da bakiye sorunu | Kalan işleri başlatmadan durur |

## Sınırlar

- Yalnız ses değişir. **Dudak hareketleri ve videonun içindeki yazılar aynı kalır.**
- Altyazılar ayrı dosya olarak gelir, videoya gömülmez.
- Çeviriyi yayınlamadan önce o dili bilen birine dinlet. Benim denememde İspanyolca bir kelime yanlış çevrildi, Türkçede "sen" ile "siz" karıştı.
- Klasörü sürekli izleyen bir program değil, komutu sen çalıştırıyorsun.

## Benim sonucum

24 Aralık 2026'da 30 saniyelik üç videoyu üç dile çevirdim. Aynı anda beş istekle **9 dublaj 3 dakika 18 saniye** sürdü, hata çıkmadı. Liste fiyatı 2,69 dolar tuttu.

Kodu Claude Code'a yazdırdım, kullandığım prompt [PROMPT.md](PROMPT.md) dosyasında. Çalıştırmak için Claude gerekmiyor: işi kodun kendisi yapıyor, bilgisayarında duran bir program gibi. Videodaki sürümden sonra klasör desteğini ekledim, birkaç hatayı düzelttim.

## Lisans

[MIT](LICENSE): kodu kullanabilir, değiştirebilir ve paylaşabilirsin. Örnek videolar ve Zeyvola adı bu lisansa dahil değil.
