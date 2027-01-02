package nl.vdzon.budget.ledger

/**
 * Maakt van de ruwe bankgegevens één herkenbare tegenpartij. Alle betalingen bij dezelfde
 * tegenpartij krijgen dezelfde [key]; daarop draait het nakijken ("alles van Albert Heijn in één
 * keer") en de eenvoudigste regel ("tegenpartij is ...").
 *
 * [detail] is de leesbare rest van de omschrijving (het doel van een overboeking, de plaats van
 * een pinbetaling), zonder rekeningnummers en bankkenmerken.
 */
data class Merchant(val key: String, val name: String, val detail: String)

object Merchants {
    /** De bank levert de omschrijving in regels van 32 tekens; robberts-assistent plakt ze met een spatie aan elkaar. */
    private const val LINE = 32
    private val space = Regex("\\s+")
    private val cardHeader = Regex("(?i)^(?:BEA|GEA),\\s*(?:Google Pay|Apple Pay|Betaalpas)\\s+(.*?)(?:,\\s*PAS\\d+|\\s+NR:|\\s+\\d{2}\\.\\d{2}\\.\\d{2}/)")
    private val cardPlace = Regex("(?i)\\d{2}\\.\\d{2}\\.\\d{2}/\\d{2}[.:]\\d{2}\\s+([^,]+?)(?:,\\s*LAND:.*|\\s+KAARTNUMMER:.*|\\s+TERUGBOEKING.*)?$")
    private val nextLabel = Regex("\\s+(?:Naam|Omschrijving|Kenmerk|IBAN|BIC|Machtiging|Incassant|Voor|Betalingskenm\\.):")
    private val trtpName = Regex("(?i)/NAME/(.+?)/(?:REMI|EREF|MARF|CSID|IBAN|BIC|ISDT)/")
    private val trtpPurpose = Regex("(?i)/REMI/(.+?)(?:/(?:EREF|MARF|CSID|IBAN|BIC|ISDT|NAME|TRTP)/|$)")
    // Betaalverwerkers die vóór de winkelnaam op het pinbonnetje staan: "CCV*Bakker", "SumUp *Kapper".
    private val processorPrefix = Regex("^(?:[\\p{L}\\p{N}.&_]{2,10}\\s?\\*\\s*)+")
    private val stationCode = Regex("(?i)^NL\\d{4}\\s+")
    private val bracketSuffix = Regex("\\s*\\([^)]*\\)?\\s*$")
    private val title = Regex("(?i)^(?:de heer|dhr\\.?|hr\\.?|mevrouw|mevr\\.?|mw\\.?)\\s+")
    private val via = Regex("(?i)^(.*?)\\s+via\\s+(\\S.*)$")
    private val personalRequest = Regex("(?i)betaalverzoek|^(?:asn|sns|bunq|knab|regiobank|triodos|revolut)\\b")
    private val inzTikkie = Regex("(?i)\\bINZ\\.? TIKKIE\\b")
    private val tikkieIn = Regex("(?i)^Tikkie ID \\d+,\\s*(.*?),\\s*Van\\s+(.*?)[,\\s]*(?:[A-Z]{2}\\d{2}[A-Z]{4}\\d+)?$")
    private val legalForm = Regex("(?i)(?:[\\s,]+(?:b\\.?\\s?v\\.?|n\\.?\\s?v\\.?|v\\.?o\\.?f\\.?|c\\.?v\\.?|gmbh|ltd\\.?|limited|s\\.?a\\.?r\\.?l\\.?|s\\.a\\.?|a\\.s\\.?|aps|ab|ou|inc\\.?|holding|nederland|netherlands|europe|ireland|international|payments?|klantenservice|sales|retail|online))+\\.?$")
    private val trailingNumber = Regex("\\s+#?\\d{2,10}$|\\s+[A-Z]{0,2}\\d{3,8}$")
    private val iban = Regex("[A-Z]{2}\\d{2}[A-Z]{4}\\d{6,18}")
    /** Tussenpersonen die het geld alleen doorgeven; de echte winkel staat dan in de omschrijving. */
    private val passThrough = Regex("(?i)^(?:(?:stichting|stg\\.?|st\\.)\\s+)?(?:(?:derdengelden|custodian|beheer)\\s+)?(mollie|adyen|buckaroo|multisafepay|pay\\.nl|paynl|stripe|sisow|icepay|worldline|ppro|ccv|online betalingen|docdata|ingenico|globalcollect|payplaza|sumup|klarna|afterpay|riverty|in3|paypal|mangopay|unzer)\\b")
    private val stopWords = setOf("bestelling", "order", "ordernummer", "factuur", "betaling", "kenmerk", "nr", "referentie", "invoice",
        "payment", "transactie", "klantnummer", "refund", "from", "via", "voor", "bij", "your", "uw", "van")
    private val particles = setOf("de", "het", "een", "van", "der", "den", "ter", "te", "en", "in", "op", "bij", "voor", "aan", "'t", "t", "d'",
        "la", "le", "du", "of", "the", "and", "by", "vd", "v.d.", "v/d", "eo", "e.o.", "e/o", "en/of")
    private val acronyms = setOf("npo", "anwb", "ing", "asr", "dela", "abn", "amro", "sns", "asn", "uwv", "svb", "duo", "cjib", "rdw", "cbr",
        "vpro", "kro", "ncrv", "avro", "bnn", "vara", "nos", "rtl", "ikea", "hema", "ics", "klm", "ns", "bp", "tui", "umc", "vumc", "ggd", "ggz",
        "kvk", "dhl", "ups", "ah", "xl", "nl", "usa", "uk", "eu", "vve", "fbto", "ohra", "vgz", "cz", "dsw", "onvz", "iza", "hvc", "ibm", "knvb",
        "atb", "mtb", "tv", "it", "ict", "ai", "aws", "dj", "ov", "pc", "bcc", "abp", "pfzw", "kwf", "wnf", "blg", "pwn", "kpn", "dpg", "nypd",
        "teso", "gvb", "ret", "htm", "aab", "eye", "ako", "nrc", "ad", "hbo", "espn", "usb", "led", "bbq", "apk", "ek", "wk", "nk", "sos", "ppro")
    private val services = mapOf("mollie" to "Mollie", "adyen" to "Adyen", "buckaroo" to "Buckaroo", "multisafepay" to "MultiSafepay",
        "pay.nl" to "Pay.nl", "paynl" to "Pay.nl", "stripe" to "Stripe", "ppro" to "PPRO", "ccv" to "CCV", "sumup" to "SumUp", "klarna" to "Klarna",
        "afterpay" to "Afterpay", "riverty" to "Riverty", "in3" to "in3", "paypal" to "PayPal", "mangopay" to "Mangopay", "unzer" to "Unzer",
        "worldline" to "Worldline", "online betalingen" to "Online Betalingen")

    /** Ketens met per filiaal een andere naam op het afschrift: allemaal één tegenpartij. */
    private val chains: List<Pair<Regex, String>> = listOf(
        "ALBERT HEIJN|AH TO GO|AH XL|AH \\d|AH$|AH BEZORG|AH ONLINE|ALBERTHEIJN" to "Albert Heijn",
        "JUMBO" to "Jumbo", "LIDL" to "Lidl", "ALDI" to "Aldi", "DIRK VDBROEK|DIRK VAN DEN BROEK|DIRK \\d|DIRK$" to "Dirk",
        "DEKAMARKT|DEKA MARKT|DEKA \\d" to "DekaMarkt", "VOMAR" to "Vomar", "PLUS \\S+|PLUS$" to "Plus", "HOOGVLIET" to "Hoogvliet",
        "COOP \\S+|COOP$" to "Coop", "SPAR \\S+|SPAR$" to "Spar", "PICNIC" to "Picnic", "EKOPLAZA" to "Ekoplaza", "GOEMANS" to "Goemans",
        "KRUIDVAT" to "Kruidvat", "ETOS" to "Etos", "TREKPLEISTER" to "Trekpleister", "HEMA" to "HEMA", "ACTION" to "Action",
        "GAMMA" to "Gamma", "PRAXIS" to "Praxis", "KARWEI" to "Karwei", "HORNBACH" to "Hornbach", "HUBO" to "Hubo",
        "INTRATUIN" to "Intratuin", "IKEA" to "IKEA", "WELKOOP" to "Welkoop", "BLOKKER" to "Blokker", "XENOS" to "Xenos", "RANZIJN" to "Ranzijn",
        "SHELL" to "Shell", "BP \\S+|BP$" to "BP", "ESSO" to "Esso", "TOTALENERGIES|TOTAL \\S+" to "TotalEnergies", "TANGO" to "Tango",
        "TINQ" to "Tinq", "TAMOIL" to "Tamoil", "TEXACO" to "Texaco", "FASTNED" to "Fastned", "ARAL" to "Aral",
        "NS GROEP|NS REIZIGERS|NS INTERNATIONAL|NS \\S+|NS$" to "NS", "NLOV[A-Z0-9]{8,}" to "OVpay", "Q ?- ?PARK" to "Q-Park", "PARKBEE" to "ParkBee",
        "INTERPARKING" to "Interparking", "SANEF" to "Sanef", "2THELOO" to "2theloo",
        "MCDONALD'?S?" to "McDonald's", "BURGER KING" to "Burger King", "KFC" to "KFC", "STARBUCKS" to "Starbucks",
        "THUISBEZORGD|TAKEAWAY\\.?COM|JUST EAT" to "Thuisbezorgd", "DOMINO" to "Domino's", "NEW YORK PIZZA" to "New York Pizza",
        "BOL\\.? ?COM|BOL$" to "bol.com", "AMAZON|AMZN" to "Amazon", "COOLBLUE" to "Coolblue", "MEDIA ?MARKT" to "MediaMarkt",
        "ZALANDO" to "Zalando", "H ?& ?M|H&M|HENNES" to "H&M", "C ?& ?A \\S+|C ?& ?A$" to "C&A", "ZARA" to "Zara", "PRIMARK" to "Primark",
        "ZEEMAN" to "Zeeman", "DECATHLON" to "Decathlon", "WEHKAMP" to "Wehkamp", "ALIEXPRESS" to "AliExpress", "ALIPAY" to "AliExpress", "TEMU" to "Temu",
        "LEVI'?S" to "Levi's", "O[' .]?NEILL" to "O'Neill", "SCAPINO" to "Scapino", "DAKA" to "Daka", "VANS" to "Vans",
        "PATHE" to "Pathé", "BASIC ?-?FIT" to "Basic-Fit", "NETFLIX" to "Netflix", "SPOTIFY" to "Spotify", "DISNEY" to "Disney+",
        "VIDEOLAND" to "Videoland", "APPLE\\.?COM|APPLE SERVICES|ITUNES" to "Apple", "GOOGLE" to "Google", "MICROSOFT|MSFT" to "Microsoft",
        "OPENAI" to "OpenAI", "ROMPSLOMP(?:\\.NL)?" to "Rompslomp", "ONE\\.COM" to "One.com",
        "(?:STICHTING )?SOS KINDERDORPEN\\w*" to "SOS Kinderdorpen", "KVK(?:\\.NL)?|KAMER VAN KOOPHANDEL" to "KVK",
        "KPN" to "KPN", "ZIGGO" to "Ziggo", "ODIDO|T-?MOBILE" to "Odido", "VODAFONE" to "Vodafone", "SIMYO" to "Simyo",
        "VATTENFALL" to "Vattenfall", "ENECO" to "Eneco", "ESSENT" to "Essent", "GREENCHOICE" to "Greenchoice",
        "(?:N\\.?V\\.? )?PWN" to "PWN", "ZILVEREN KRUIS" to "Zilveren Kruis", "CENTRAAL BEHEER" to "Centraal Beheer", "INTERPOLIS" to "Interpolis",
        "BELASTINGDIENST" to "Belastingdienst", "INT\\.? ?CARD SERVICES|INTERNATIONAL CARD SERVICES|ICS \\S+|ICS$" to "ICS creditcard",
        "GELDMAAT" to "Geldmaat", "TIKKIE" to "Tikkie", "PAYPAL" to "PayPal", "KLARNA" to "Klarna",
        "MARKTPLAATS" to "Marktplaats", "VINTED" to "Vinted", "POSTNL" to "PostNL", "DHL" to "DHL", "ANWB" to "ANWB",
        "BOOKING\\.? ?COM" to "Booking.com", "AIRBNB" to "Airbnb", "TRANSAVIA" to "Transavia", "KLM" to "KLM", "RYANAIR" to "Ryanair",
        "EASYJET" to "easyJet", "POSTCODE ?LOTERIJ|NATIONALE POSTCODE" to "Postcode Loterij", "STAATSLOTERIJ" to "Staatsloterij",
        "ABN ?AMRO(?: BANK)?$" to "ABN AMRO", "BRAND NEW DAY" to "Brand New Day", "DEGIRO|FLATEX ?DEGIRO" to "DEGIRO",
    ).map { (pattern, name) -> Regex("^(?:$pattern)(?=$|[^A-Z0-9])", RegexOption.IGNORE_CASE) to name }

    fun of(counterparty: String, description: String): Merchant {
        val raw = description.trim()
        val text = raw.replace(space, " ")
        val isCash = text.startsWith("GEA,", true)
        val isCard = isCash || text.startsWith("BEA,", true)
        val purpose = if (isCard) "" else field(raw, "Omschrijving").ifBlank { trtpPurpose.find(text)?.groupValues?.get(1).orEmpty() }.replace(space, " ").trim()
        var source = when {
            isCash -> "Geldopname"
            isCard -> counterparty.ifBlank { cardHeader.find(text)?.groupValues?.get(1).orEmpty() }
            // De naam in de omschrijving is volledig; het losse veld van de bank is op 24 tekens afgekapt.
            else -> field(raw, "Naam").ifBlank { counterparty }.ifBlank { trtpName.find(text)?.groupValues?.get(1).orEmpty() }
        }.replace(space, " ").trim()
        val bankItself = source.isBlank() && text.startsWith("ABN AMRO Bank", true)
        if (bankItself) source = "ABN AMRO"
        // Revolut geeft bij eigen kosten en opwaarderen geen naam mee; dan zegt de omschrijving waar het om gaat.
        if (source.isBlank() && !text.startsWith("SEPA", true) && !text.startsWith("/TRTP", true)) source = tidy(text, "").take(60).trim()

        // Een Tikkie die bij ons binnenkomt: wie betaalde en waarvoor staat in de omschrijving.
        if (inzTikkie.containsMatchIn(source)) {
            val m = tikkieIn.find(purpose)
            val detail = if (m != null) "${m.groupValues[1].trim()} · van ${m.groupValues[2].trim().trimEnd(',')}" else tidy(purpose, "Tikkie")
            return Merchant("TIKKIE", "Tikkie", detail.take(160))
        }

        // "Jansen via Tikkie" is een betaling aan Jansen; "Winkel via Stichting Mollie" aan de winkel.
        var suffix = ""
        via.find(source)?.let { m ->
            val who = m.groupValues[1].trim()
            val through = m.groupValues[2]
            if (who.isNotBlank()) {
                source = who
                suffix = when {
                    through.contains("tikkie", true) -> "Tikkie"
                    personalRequest.containsMatchIn(through) && !through.contains("zakelijk", true) -> "betaalverzoek"
                    else -> ""
                }
            }
        }

        var through = ""
        if (!isCard && suffix.isEmpty() && passThrough.containsMatchIn(source)) {
            // Alleen de betaaldienst als naam: de winkel staat dan (soms) in het doel van de betaling.
            val word = passThrough.find(source)!!.groupValues[1].lowercase()
            val service = services[word] ?: word.replaceFirstChar(Char::uppercase)
            val shop = shopFromPurpose(purpose)
            source = shop.ifBlank { service }
            if (shop.isNotBlank()) through = service
        }

        val cleaned = clean(source)
        val alias = chain(cleaned)
        val base = (alias ?: display(cleaned)).ifBlank { "Onbekend" }.take(100)
        val name = when {
            suffix.isNotEmpty() -> "$base ($suffix)"
            through.isNotEmpty() && alias == null && !through.equals(base, true) -> "$base (via $through)"
            else -> base
        }
        val key = keyOf(name)
        val detail = when {
            isCard -> cardPlace.find(text)?.groupValues?.get(1)?.trim()?.let { if (it.contains('.')) it.lowercase() else display(it) }.orEmpty()
            purpose.isNotBlank() -> tidy(purpose, base)
            bankItself -> text.replace(Regex("(?i)^ABN AMRO Bank N\\.?V\\.?\\s*"), "").replace(Regex("(?i)^Uw (\\S+) is beschikbaar.*$"), "$1")
            text.startsWith("SEPA", true) || text.startsWith("/TRTP", true) -> ""
            else -> tidy(text, base)
        }
        return Merchant(key, name, detail.take(160))
    }

    private fun keyOf(name: String) = name.uppercase().replace("'", "").replace("’", "").replace(Regex("[^\\p{L}\\p{N}]+"), " ").trim().ifBlank { "ONBEKEND" }

    /** Betaaldiensten die op een creditcardafschrift vóór de winkel staan: "PAYPAL *WINKEL", "SUMUP *KAPPER". */
    private val cardProcessor = Regex("(?i)^(?:paypal|pp|sum ?up|ccv|i?zettle|ztl|sq|square|mollie|adyen|stripe|bck|buckaroo|klarna|pay\\.?nl|msp|multisafepay|worldline|payu|shopify|paddle|paddle\\.net|fs|dri|2co|tmc|lsp)$")

    /**
     * Een regel van een creditcardafschrift. Daar staat het bedrijf vóór het sterretje en erna wat je
     * kocht of een kenmerk ("GOOGLE *CLOUD AB12CD", "AMZN MKTP NL*AB12CD34"); bij een bankpas is het
     * andersom ("CCV*Bakker"). Alleen bij een betaaldienst ("PAYPAL *WINKEL") is de winkel het tweede deel.
     */
    fun ofCard(merchant: String, place: String, country: String, foreign: String): Merchant {
        val raw = merchant.replace(space, " ").trim()
        val star = raw.indexOf('*')
        val before = if (star > 0) raw.substring(0, star).trim() else ""
        val company = alnum(before).length >= 2 && !cardProcessor.matches(before)
        val cleaned = clean(if (company) before else raw)
        val name = (chain(cleaned) ?: display(cleaned)).ifBlank { "Onbekend" }.take(100)
        fun words(text: String) = text.split(' ').filter { it.isNotBlank() && !isCode(it) }.joinToString(" ")
        val bought = if (company) display(words(raw.substring(star + 1))) else ""
        // De plaats staat in hoofdletters op het afschrift; het land blijft de afkorting van drie letters.
        val town = words(place).lowercase().split(' ').joinToString(" ") { it.replaceFirstChar(Char::uppercase) }
        val where = listOf(town, country.trim()).filter { it.isNotBlank() }.joinToString(" ")
        val detail = listOf("Creditcard", bought.takeUnless { alnum(it).isEmpty() || alnum(name).contains(alnum(it)) }.orEmpty(), where, foreign.trim())
            .filter { it.isNotBlank() }.joinToString(", ")
        return Merchant(keyOf(name), name, detail.take(160))
    }

    /**
     * Eén veld uit een SEPA-omschrijving ("Naam: ...", "Omschrijving: ..."), met de regelafbreking
     * van de bank hersteld. Elk veld begint op een nieuwe regel, dus de eerste regel van de waarde
     * is 32 tekens min het label.
     */
    private fun field(raw: String, label: String): String {
        val start = Regex("(?:^|\\s)$label: ?").find(raw)?.let { it.range.last + 1 } ?: return ""
        val end = nextLabel.find(raw, start)?.range?.first ?: raw.length
        return unwrap(raw.substring(start, end).trimEnd(), LINE - label.length - 2)
    }

    /**
     * Haalt de naden uit een tekst die op vaste breedte is afgebroken. Na een volle regel is de
     * spatie alleen de naad ("Belastin gadviseurs" wordt weer één woord); eindigde de regel juist
     * op een woordgrens, dan staat er een dubbele spatie of zit de spatie één plek eerder.
     */
    internal fun unwrap(value: String, firstLine: Int): String {
        val text = StringBuilder(value)
        var seam = firstLine
        while (seam > 0 && seam < text.length) {
            if (text[seam] == ' ') text.deleteCharAt(seam)
            else if (text[seam - 1] != ' ') break // de tekst volgt het raster niet (meer); laat de rest zoals hij is
            seam += LINE
        }
        return text.toString()
    }

    private fun clean(value: String): String {
        var s = value.replace(space, " ").trim().trimStart('.', ',', '-', '*', ' ')
        s = s.replace(Regex("\\.{2,3}39\\."), "'").replace(" . ", " & ") // de bank schrijft & en ' als punten
        s = s.replace(processorPrefix, "").trim()
        s = s.replace(stationCode, "")
        s = s.replace(bracketSuffix, "").trimEnd('.', ',', '-', '*', ' ')
        s = s.replace(title, "")
        repeat(2) { s = s.replace(legalForm, "").trim().trimEnd(',', '.', '-', '*').trim() }
        s = s.replace(trailingNumber, "").trim()
        return s
    }

    private fun chain(cleaned: String): String? = chains.firstOrNull { it.first.containsMatchIn(cleaned) }?.second

    /** Een winkelnaam uit het doel van de betaling; kenmerken en losse codes vallen af. */
    private fun shopFromPurpose(purpose: String): String {
        val words = purpose.replace(iban, " ").split(Regex("[\\s,;:/|]+"))
            .map { it.trim('.', '-', '_', '*', '(', ')') }
            .filter(::wordlike)
            .filterNot { it.lowercase() in stopWords }
            .take(4)
        return if (words.sumOf { it.length } >= 4) words.joinToString(" ") else ""
    }

    private val plainWord = Regex("^(?:\\p{Lu}+|\\p{Lu}?\\p{Ll}+(?:\\p{Lu}\\p{Ll}+){0,2})$")
    private fun wordlike(token: String): Boolean =
        token.length >= 2 && token.none(Char::isDigit) && token.split('.', '\'', '&', '-').all { it.isEmpty() || plainWord.matches(it) } &&
            token.any(Char::isLetter)

    /** Het doel van de betaling zonder rekeningnummers, lange nummers en bankcodes. */
    private fun tidy(purpose: String, name: String): String {
        var s = purpose.replace(iban, " ").split(' ').filter { it.isNotBlank() && !isCode(it) }
            .dropWhile { token -> token.none(Char::isLetter) }.joinToString(" ")
        // Betaalverzoeken herhalen de naam van de ontvanger in de omschrijving.
        if (name.length >= 4) s = s.replace(Regex(Regex.escape(name), RegexOption.IGNORE_CASE), " ").replace(leftover, " ")
        s = s.replace(space, " ").trim(' ', ',', '.', '-', ':', ';', '/', '·')
        return if (alnum(s).isEmpty() || alnum(name).contains(alnum(s))) "" else s
    }

    private val leftover = Regex("(?i)(?<=^|\\s)(?:\\.nl|\\.com|b\\.?v\\.?|n\\.?v\\.?|inc\\.?|ltd\\.?|limited|via stripe)(?=$|\\s)")

    private fun alnum(value: String) = value.uppercase().filter(Char::isLetterOrDigit)

    private fun isCode(token: String): Boolean {
        val t = token.trim(',', '.', ';', ':', '(', ')')
        val digits = t.count(Char::isDigit)
        val letters = t.count(Char::isLetter)
        if (digits + letters != t.length) return false
        // Willekeurige tekenreeksen: lang, met hoofd- en kleine letters door elkaar.
        if (t.length >= 14 && t.zipWithNext().count { (a, b) -> a.isLetter() && b.isLetter() && a.isUpperCase() != b.isUpperCase() } >= 5) return true
        if (digits == 0) return false
        if (letters == 0) return t.length >= 6
        return (t.length >= 6 && t == t.uppercase()) || (t.length >= 8 && t.all { it.isDigit() || it in 'a'..'f' }) || (t.length >= 10 && digits >= 3)
    }

    /** HOOFDLETTERNAMEN en namen zonder hoofdletters leesbaar maken; gewone schrijfwijze blijft zoals hij is. */
    private fun display(value: String): String {
        val letters = value.filter(Char::isLetter)
        if (letters.isEmpty()) return value
        val upper = letters.count(Char::isUpperCase)
        val shouting = upper >= letters.length * 0.8 && letters.length > 4
        if (!shouting && upper > 0) return value
        return value.lowercase().split(" ").mapIndexed { index, word ->
            val bare = word.trim('.', ',', '(', ')')
            when {
                word.isBlank() -> word
                bare in acronyms -> word.uppercase()
                index > 0 && word in particles -> word
                Regex("^(?:[a-z]\\.)+[a-z]?$").matches(word) || bare.length == 1 -> word.uppercase()
                bare.length <= 4 && bare.none { it in "aeiouy" } && bare.all(Char::isLetter) -> word.uppercase()
                else -> word.split("-").joinToString("-") { part -> part.replaceFirstChar(Char::uppercase) }
            }
        }.joinToString(" ")
    }
}
