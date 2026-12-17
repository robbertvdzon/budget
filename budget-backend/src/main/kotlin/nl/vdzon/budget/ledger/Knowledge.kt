package nl.vdzon.budget.ledger

import java.math.BigDecimal

/** De categorieën waarmee een nieuw huishoudboekje begint; daarna is alles aan te passen. */
data class DefaultCategory(val sys: String, val name: String, val icon: String, val color: String, val kind: String, val period: String = "M",
    /** Waar de categorie voor bedoeld is; de gebruiker kan de tekst aanpassen. */
    val description: String = "")

/**
 * Ingebouwde herkenning. Wat hiermee een categorie krijgt, geldt als ingedeeld; de gebruiker kan
 * het controleren en verplaatsen, maar hoeft het niet te bevestigen. Wat niet herkend wordt, komt
 * in de categorie [UNKNOWN] en is het enige dat om een keuze vraagt.
 */
object Knowledge {
    const val EXPENSE = "EXPENSE"
    const val INCOME = "INCOME"
    const val EXCLUDED = "EXCLUDED"
    /** De restpost voor uitgaven die nergens onder vallen; de app vult hem zelf en hij is te begroten. */
    const val UNKNOWN = "ONBEKEND"
    val unknownCategory = DefaultCategory(UNKNOWN, "Nog te beoordelen", "❓", "#9aa0a6", EXPENSE,
        description = "Uitgaven die de app niet herkent. Deze categorie loopt leeg naarmate je meer indeelt.")

    val defaults = listOf(
        DefaultCategory("BOODSCHAPPEN", "Boodschappen", "🛒", "#3d9a50", EXPENSE, description = "Dagelijkse boodschappen: supermarkt, bakker, slager, groenteboer, markt en slijterij."),
        DefaultCategory("WONEN", "Wonen", "🏠", "#8a6d3b", EXPENSE, description = "Hypotheek of huur, gemeentelijke en waterschapsbelasting, VvE en schoonmaak."),
        DefaultCategory("ENERGIE", "Energie en water", "⚡", "#d9a400", EXPENSE, description = "Gas, stroom, warmte en water."),
        DefaultCategory("VERZEKERING", "Verzekeringen", "🛡️", "#4a6fa5", EXPENSE, description = "Alle verzekeringen: zorg, auto, woonhuis, inboedel, aansprakelijkheid, rechtsbijstand en uitvaart."),
        DefaultCategory("ABONNEMENT", "Abonnementen en telecom", "📱", "#7b61c9", EXPENSE, description = "Internet, telefoon en tv, streaming, kranten en tijdschriften, apps en andere abonnementen."),
        DefaultCategory("VERVOER", "Vervoer", "🚗", "#2f8fa8", EXPENSE, description = "Brandstof, laden, parkeren, tol, openbaar vervoer, onderhoud, wegenbelasting en de fiets."),
        DefaultCategory("ZORG", "Zorg", "🩺", "#d1495b", EXPENSE, description = "Apotheek, tandarts, fysio, huisarts, ziekenhuis en opticien. De zorgverzekering staat bij Verzekeringen."),
        DefaultCategory("VERZORGING", "Persoonlijke verzorging", "💇", "#c66aa8", EXPENSE, description = "Drogist, kapper, schoonheidssalon en verzorgingsproducten."),
        DefaultCategory("KLEDING", "Kleding", "👕", "#5b7fd6", EXPENSE, description = "Kleding en schoenen, ook de schoenmaker en de stomerij."),
        DefaultCategory("HUISTUIN", "Huis en tuin", "🔨", "#a0703a", EXPENSE, description = "Bouwmarkt, tuincentrum, meubels, inrichting en de klusjesman."),
        DefaultCategory("WINKELEN", "Winkelen", "🛍️", "#e07a3f", EXPENSE, description = "Losse aankopen, klein en groot: webwinkels, elektronica, huishoudelijke spullen en luxe aankopen."),
        DefaultCategory("UITETEN", "Uit eten en drinken", "🍽️", "#e2574c", EXPENSE, description = "Restaurant, café, lunch, koffie onderweg, afhalen en bezorgen."),
        DefaultCategory("VRIJETIJD", "Vrije tijd", "🎭", "#9b5fc0", EXPENSE, description = "Sport en hobby, bioscoop, theater, museum, uitjes, boeken en loterij."),
        DefaultCategory("VAKANTIE", "Vakantie", "✈️", "#1f9d8b", EXPENSE, "Y", description = "Reizen en verblijf: vluchten, treinen, veerboten, hotels, campings en vakantiehuizen."),
        DefaultCategory("GOEDDOEL", "Goede doelen", "💝", "#c2577f", EXPENSE, description = "Giften en donaties aan goede doelen."),
        DefaultCategory("CADEAU", "Cadeaus", "🎁", "#d6608f", EXPENSE, description = "Cadeaus, bloemen en kaarten voor anderen."),
        DefaultCategory("BELASTING", "Belastingen", "🏛️", "#6b7280", EXPENSE, description = "Belastingdienst en CJIB. Gemeentelijke belasting staat bij Wonen, wegenbelasting bij Vervoer."),
        DefaultCategory("BANK", "Bankkosten", "🏦", "#64748b", EXPENSE, description = "Kosten van de bank: betaalpakket, pas en rente."),
        DefaultCategory("CREDITCARD", "Creditcard", "💳", "#52607a", EXPENSE, description = "De afrekening van de creditcard, zolang het afschrift niet is ingelezen. Lees je afschriften in bij Rekeningen, dan valt elke aankoop in zijn eigen categorie."),
        DefaultCategory("ZAKELIJK", "Zakelijk", "💼", "#475569", EXPENSE, description = "Uitgaven voor het eigen bedrijf, zoals software, hosting en de boekhouding."),
        DefaultCategory("OVERIG", "Overig", "📦", "#8b8f98", EXPENSE, description = "Kleine dingen die in geen enkele andere categorie passen."),
        unknownCategory,
        DefaultCategory("SALARIS", "Salaris", "💶", "#2e9e6b", INCOME, description = "Loon en salaris."),
        DefaultCategory("INKOMEN", "Overige inkomsten", "💰", "#4caf7d", INCOME, description = "Andere inkomsten, zoals toeslagen, teruggaaf van de belasting en uitkeringen."),
        DefaultCategory("INTERN", "Eigen rekeningen", "🔁", "#94a3b8", EXCLUDED, description = "Overboekingen tussen jullie eigen rekeningen."),
        DefaultCategory("SPAREN", "Sparen en beleggen", "🐖", "#7c93b8", EXCLUDED, description = "Sparen, beleggen en pensioen."),
    )

    /** De indeling van robberts-assistent, vertaald naar een voorstel hier. */
    private val assistant = mapOf(
        "GROCERIES" to "BOODSCHAPPEN", "HOUSING" to "WONEN", "DIY" to "HUISTUIN", "INSURANCE" to "VERZEKERING",
        "TRANSPORT" to "VERVOER", "HEALTH" to "ZORG", "CLOTHING" to "KLEDING", "TAX" to "BELASTING", "BUSINESS" to "ZAKELIJK",
        "PENSION" to "SPAREN", "CHARITY" to "GOEDDOEL", "BANK_FEES" to "BANK", "CREDIT_CARD" to "CREDITCARD", "HOLIDAY" to "VAKANTIE",
        "INTERNAL" to "INTERN", "INCOME" to "INKOMEN",
    )
    private val deliberate = setOf("USER", "RULE")
    fun hintOf(assistantCategory: String, assistantSource: String): String = when {
        // "Inkomsten" is bij robberts-assistent ook de restpost voor elke bijschrijving zonder regel,
        // en "Wonen" was daar een brede post; die tellen alleen als ze bewust zo zijn ingedeeld.
        assistantCategory == "INCOME" && assistantSource !in deliberate + "LEARNED" -> ""
        assistantCategory == "HOUSING" && assistantSource !in deliberate -> ""
        // "Extra" (de restpost daar) levert bewust geen voorstel op: liever kiezen dan blind "Overig".
        else -> assistant[assistantCategory].orEmpty()
    }

    /** Tegenpartijen waar het doel per keer verschilt; die bekijk je per betaling. */
    private val mixedByDefault = Regex("^(?:TIKKIE|PAYPAL|KLARNA|GELDOPNAME|MARKTPLAATS|MOLLIE|ADYEN|BUCKAROO|STRIPE|MULTISAFEPAY|SUMUP|AFTERPAY|RIVERTY|PPRO|UNZER|MANGOPAY)(?: |$)|(?: TIKKIE| BETAALVERZOEK)$")
    fun mixedByDefault(key: String) = mixedByDefault.containsMatchIn(key)

    private class Entry(val sys: String, pattern: String, anywhere: Boolean = false) {
        val regex = Regex(if (anywhere) "(?:^| )(?:$pattern)(?= |$)" else "^(?:$pattern)(?= |$)")
    }
    private fun start(sys: String, pattern: String) = Entry(sys, pattern)
    private fun word(sys: String, pattern: String) = Entry(sys, pattern, anywhere = true)

    // De volgorde telt: de eerste treffer wint. Eerst bekende namen, dan algemene woorden, en
    // als laatste de vangnetten. Korte namen die ook een voor- of achternaam kunnen zijn
    // (Dirk, Plus, Bakker) tellen alleen als de hele tegenpartij zo heet.
    private val entries = listOf(
        start("UITETEN", "UBER EATS|UBEREATS"),
        start("BOODSCHAPPEN", "ALBERT HEIJN|JUMBO|LIDL|ALDI|DIRK$|DEKAMARKT|VOMAR|PLUS$|HOOGVLIET|COOP$|SPAR$|NETTORAMA|PICNIC|CRISP|EKOPLAZA|ODIN|MARQT|BONI|POIESZ|JAN LINDERS|GALL GALL|MITRA|GOEMANS|SIEBE REITSMA|DAVIDSON GROENTEN|SIMONS KAAS|WOERDENSE KAASBOER|BILLA|MPREIS|FENEBERG|CARREFOUR|REWE|EDEKA|DELHAIZE|COLRUYT|TESCO|SAINSBURY|INTERMARCHE|LECLERC|MERCADONA|HELLOFRESH|FLINK|GORILLAS"),
        start("ENERGIE", "VATTENFALL|ENECO|ESSENT|GREENCHOICE|BUDGET ENERGIE|ENERGIEDIRECT|OXXIO|VANDEBRON|ZONNEPLAN|FRANK ENERGIE|TIBBER|ENGIE|DELTA ENERGIE|PURE ENERGIE|NEXT ENERGY|PWN|VITENS|DUNEA|EVIDES|WATERNET|BRABANT WATER|OASEN|WML|WARMTE GROEP|HVC|STADSVERWARMING"),
        start("ABONNEMENT", "KPN|ZIGGO|ODIDO|TELE2|VODAFONE|SIMYO|BEN NEDERLAND|LEBARA|YOUFONE|HOLLANDSNIEUWE|SIMPEL|DELTA FIBER|FREEDOM INTERNET|NETFLIX|SPOTIFY|DISNEY|VIDEOLAND|HBO|PRIME VIDEO|AMAZON PRIME|APPLE|GOOGLE|YOUTUBE|MICROSOFT|ADOBE|DROPBOX|NPO|NLZIET|STORYTEL|KOBO|AUDIBLE|DPG MEDIA|MEDIAHUIS|NRC|VOLKSKRANT|TELEGRAAF|HET PAROOL|NOORDHOLLANDS DAGBLAD|CONSUMENTENBOND|PATHE THUIS|VIAPLAY|ESPN|CANAL DIGITAAL|1PASSWORD|ICLOUD|ONE COM"),
        start("ZAKELIJK", "KVK|KAMER VAN KOOPHANDEL|ROMPSLOMP|MONEYBIRD|TRANSIP|HETZNER|GITHUB|JETBRAINS|AWS|AMAZON WEB SERVICES|OPENAI|ANTHROPIC|CLAUDE AI|CURSOR AI|DIGITALOCEAN|CLOUDFLARE|NAMECHEAP|ENABLE BANKING"),
        start("VERZEKERING", "ZILVEREN KRUIS|CZ|VGZ|MENZIS|ONVZ|DSW|FBTO|INTERPOLIS|CENTRAAL BEHEER|OHRA|INSHARED|UNIVE|AEGON|ASR|A S R|ALLIANZ|DITZO|NN$|NN SCHADE|NN LEVEN|NN NON|NATIONALE NEDERLANDEN|REAAL|DELA|MONUTA|ARAG|DAS RECHTSBIJSTAND|HARMONY INSURANCES|VOOGD|ACHMEA|ANDERZORG|ZIEZO|PROMOVENDUM|IZA|IZZ|UNITED CONSUMERS"),
        start("VERVOER", "SHELL|BP$|ESSO|TOTALENERGIES|TANGO|TINQ|TAMOIL|TEXACO|Q8|GULF|ARGOS|FIRELOCK|AVIA|BERKMAN|LUKOIL|MAKRO TANK|FASTNED|ALLEGO|NS$|OV CHIPKAART|TRANSLINK|OVPAY|GVB|CONNEXXION|ARRIVA|RET$|HTM$|EBS$|QBUZZ|KEOLIS|ANWB|RDW|CBR|KWIK FIT|PROFILE TYRE|CARGLASS|HALFORDS|LOOGMAN|SWAPFIETS|UBER|BOLT|FREE NOW|GREENWHEELS|MYWHEELS|SIXT|HERTZ|EUROPCAR|SNAPPCAR|FLIXBUS|NLOV\\w+|Q PARK|PARKBEE|INTERPARKING|STADSPARKEREN|YELLOWBRICK|PARKMOBILE|EASYPARK|PARKLINE|SANEF|ARAL|TESO|PARK|PARKEREN|PARKING|P\\d"),
        start("UITETEN", "MCDONALDS|BURGER KING|KFC|SUBWAY|DOMINOS|NEW YORK PIZZA|THUISBEZORGD|DELIVEROO|STARBUCKS|LA PLACE|FEBO|SMULLERS|LOETJE|HAPPY ITALY|VAPIANO|BAKKER BART|DUNKIN|FIVE GUYS|WAGAMAMA|JULIAS|KIOSK|HMSHOST|BRAFOER|KOFFIEPOST|KOFFIE DIK|DE PATATOLOOG|GASTERIJ|BACKWERK|BRIOCHE DOREE"),
        start("VRIJETIJD", "PATHE|KINEPOLIS|VUE$|TICKETMASTER|TICKETSWAP|EVENTIM|DE EFTELING|EFTELING|NATURA ARTIS|ARTIS|NATURALIS|WALIBI|BASIC FIT|SPORTCITY|ANYTIME FITNESS|FIT FOR FREE|DECATHLON|INTERSPORT|DAKA|BRUNA|AKO$|READSHOP|THE READ SHOP|POSTCODE LOTERIJ|STAATSLOTERIJ|VRIENDENLOTERIJ|TOTO$|ZETURF|STEAM|PLAYSTATION|NINTENDO|XBOX|GAMESTATE|CINEWORLD|DE FILMKOEPEL|CORSO|STRAVA|PARADISO|MELKWEG|ZIGGO DOME|AFAS LIVE|CAPRERA|PODIUM VICTORIE|HUIS VAN HILDE|KASTEEL|BURGENWELT|STEDELIJK MUSEUM|RIJKSMUSEUM|MADURODAM|DUINRELL|SLAGHAREN|TOVERLAND|AVONTURENPARK|BEEKSE BERGEN|DIERGAARDE|BLIJDORP|BURGERS ZOO|WILDLANDS|LINNAEUSHOF|EUROPA PARK"),
        start("KLEDING", "H M$|ZARA$|C A$|ZALANDO|VINTED|ABOUT YOU|PRIMARK|ZEEMAN|WE FASHION|THE STING|ONLY$|VERO MODA|JACK JONES|ESPRIT|G STAR|SUPERDRY|DESIGUAL|UNDIEMEISTER|ADIDAS|NIKE|VANS$|VANS EUROPE|ONEILL|LEVIS|AMERICA TODAY|TANTILLY|VAN HAREN|SCAPINO|OMODA|MANFIELD|SHOEBY|COOLCAT|MS MODE|BONPRIX|UNIQLO|BERSHKA|PULL BEAR|SNIPES|FOOT LOCKER|PERRY SPORT|HUNKEMOLLER|TOMMY HILFIGER|CALVIN KLEIN|SISSY BOY|COSTES|TERSTAL|WIBRA|BJORN BORG|SUITSUPPLY"),
        start("HUISTUIN", "GAMMA|PRAXIS|KARWEI|HORNBACH|HUBO|BAUHAUS|TOOLSTATION|IKEA|JYSK|LEEN BAKKER|KWANTUM|INTRATUIN|WELKOOP|GROENRIJK|OVERVECHT|RANZIJN|BOERENBOND|BETER BED|SWISS SENSE|BRICO|LEROY MERLIN|OBI$|ZARA HOME|H M HOME|LOODS 5|RIVIERA MAISON|SOSTRENE GRENE|DILLE KAMILLE|WESTWING|FONQ"),
        start("VERZORGING", "KRUIDVAT|ETOS|TREKPLEISTER|DA DROGIST|DOUGLAS|ICI PARIS|RITUALS|BRAINWASH|HOLLAND BARRETT|THE BODY SHOP|SEPHORA|LUSH$"),
        start("VAKANTIE", "BOOKING COM|AIRBNB|LANDAL|CENTER PARCS|ROOMPOT|NATUURHUISJE|KLM|TRANSAVIA|EASYJET|RYANAIR|VUELING|LUFTHANSA|TUI$|TUI NEDERLAND|CORENDON|SUNWEB|D REIZEN|EUROCAMP|EUROSTAR|THALYS|DFDS|STENA|PEZID|EXPEDIA|HOTELS COM|VRBO|BELVILLA|INTERHOME|NOVASOL|MS HOTELLAROYALE|ACSI|SCHIPHOL"),
        word("GOEDDOEL", "CORDAID|SAVE THE CHILDREN|FREE A GIRL|ANTONI VAN LEEUWENHOEK|KWF|KONINGIN WILHELMINA FONDS|RODE KRUIS|UNICEF|WNF|WERELD NATUUR FONDS|WERELDNATUURFONDS|GREENPEACE|AMNESTY|ARTSEN ZONDER GRENZEN|OXFAM|NATUURMONUMENTEN|HARTSTICHTING|LONGFONDS|NIERSTICHTING|DIERENBESCHERMING|PLAN INTERNATIONAL|WAR CHILD|LEGER DES HEILS|VOEDSELBANK|ALZHEIMER|VLUCHTELINGENWERK|CLINICLOWNS|STICHTING AAP|VOGELBESCHERMING|GIRO555|GOFUNDME|UNHCR|MAAG LEVER DARM|DIABETES FONDS|REUMA|EPILEPSIEFONDS|HERSENSTICHTING|KIKA|MAKE A WISH|LILIANE FONDS|TERRE DES HOMMES|SOS KINDERDORPEN|WAKKER DIER|MILIEUDEFENSIE|BRANDWONDEN|ZONNEBLOEM|MENSEN IN NOOD|KERK IN ACTIE|STICHTING VLUCHTELING|DOKTERS VAN DE WERELD|MERCY SHIPS|COMPASSION|WORLD VISION"),
        start("CADEAU", "FLEUROP|GREETZ|HALLMARK|KAARTJE2GO|VVV|BLOOMON|YOUR SURPRISE"),
        start("WINKELEN", "BOL COM|AMAZON|COOLBLUE|MEDIAMARKT|HEMA|ACTION|XENOS|BLOKKER|WEHKAMP|ALIEXPRESS|TEMU|FLYING TIGER|BIG BAZAR|SO LOW|BCC$|ALTERNATE|AZERTY|KIJKSHOP|ETSY|EBAY|SHEIN|DE BIJENKORF|BIJENKORF|TK MAXX|POSTNL|DHL"),
        start("BELASTING", "BELASTINGDIENST|CJIB"),
        start("WONEN", "FLORIUS|OBVION|MUNT HYPOTHEKEN|HYPOTRUST|BLG WONEN|VVE|WONINGSTICHTING|WOONSTICHTING|COCENSUS|GBLT|BSGR|SVHW|BELASTINGSAMENWERKING|HOOGHEEMRAADSCHAP|WATERSCHAP"),
        start("CREDITCARD", "ICS CREDITCARD|AMERICAN EXPRESS|VISA CARD|MASTERCARD"),
        start("SPAREN", "DEGIRO|BRAND NEW DAY|MEESMAN|PEAKS|BUX$|SAXO|BINCK|TRADE REPUBLIC|RAISIN|NORTHERN TRUST|BITVAVO|COINBASE|KRAKEN|EVI VAN LANSCHOT|ABP$|PFZW|ZWITSERLEVEN"),
        // Algemene woorden. Parkeren eerst: "Gemeente X parkeren" is vervoer, geen gemeentelijke heffing.
        word("VERVOER", "PARKEREN|PARKING|PARKEERGARAGE|PARKEERBEHEER|PARK$|P\\d|TOL|TUNNEL|AUTOROUTE|AUTOROUTES|ASFINAG|VIGNET"),
        word("VERZEKERING", "VERZEKERING|VERZEKERINGEN|ASSURANTIE|ASSURANTIEN|UITVAARTVERZEKERING|INSURANCE|INSURANCES"),
        word("ZORG", "APOTHEEK|TANDARTS|TANDARTSEN|TANDARTSPRAKTIJK|MONDZORG|MONDHYGIENIST|FYSIO|FYSIOTHERAPIE|HUISARTS|HUISARTSEN|ZIEKENHUIS|INFOMEDICS|FAMED|OPTICIEN|PEARLE|SPECSAVERS|HANS ANDERS|EYE WISH|CHIROPRACTIE|CHIROPRACTOR|OSTEO|OSTEOPAAT|OSTEOPATHIE|PSYCHOLOOG|GGZ|ORTHODONTIST|PODOLOOG|DERMATOLOGIE|AUDICIEN|BETER HOREN|KLINIEK|MEDISCH|MEDICAL|UMC|GGD|TROMBOSEDIENST"),
        word("VAKANTIE", "HOTEL|HOSTEL|CAMPING|APARTHOTEL|APARTMENTS|APPARTEMENTEN|VAKANTIEPARK|VAKANTIEHUIS|VAKANTIEWONING|BUNGALOWPARK|FERIENWOHNUNG|REISBUREAU|SKIPAS|SKIVERHUUR|BERGBAHN|BERGBAHNEN|SEILBAHN"),
        word("BOODSCHAPPEN", "SUPERMARKT|BAKKERIJ|BAECKEREI|BACKEREI|BOULANGERIE|BANKETBAKKERIJ|SLAGERIJ|KEURSLAGER|GROENTEN|GROENTEBOER|GROENTEMAN|KAASBOER|KAASHANDEL|VISHANDEL|VISBOER|POELIER|NOTENBAR|SLIJTERIJ|TOKO|WEEKMARKT|BOERDERIJWINKEL|NATUURWINKEL"),
        word("VERVOER", "TANKSTATION|TANKSHOP|TANKSTELLE|TANKS|RASTANLAGE|RASTSTATTE|BENZINE|GARAGE|AUTOBEDRIJF|AUTOSERVICE|AUTOWAS|WASSTRAAT|CARWASH|BANDEN|APK|TAXI|RIJWIELEN|FIETSEN|FIETSENWINKEL|TWEEWIELERS|FIETSPLUS|LAADPAAL|LAADPUNT"),
        word("UITETEN", "RESTAURANT|RISTORANTE|TRATTORIA|CAFE|GRAND CAFE|GRANDCAFE|EETCAFE|BRASSERIE|BISTRO|PIZZERIA|PIZZA|SUSHI|WOK|GRILL|GRILLROOM|SNACKBAR|CAFETARIA|FRIETHUIS|FRIETHUYS|FRIET|PATAT|LUNCHROOM|LUNCH|KOFFIE|KOFFIEBAR|COFFEE|ESPRESSO|IJSSALON|GELATO|BEACHCLUB|STRANDPAVILJOEN|PAVILJOEN|PANNENKOEKENHUIS|PANNENKOEK|BAR|PUB|TAPAS|STEAKHOUSE|EETHUIS|DINER|BURGER|POKE|RAMEN|KEBAB|SHOARMA|DONER|BAKERY|PATISSERIE|TEAROOM|PROEFLOKAAL|BROUWERIJ|WIJNBAR|HORECA|HOREC|CATERING|TAVERNE|GASTHAUS|GASTHOF|WIRT|STUBE|ALM|SEEALM|SKISTADL|KITCHEN|SPORTCAFE|OLIEBOLLEN|SELECTA|EETKAMER"),
        word("VRIJETIJD", "BIOSCOOP|THEATER|SCHOUWBURG|MUSEUM|MUSEUMKAART|DIERENTUIN|ZOO|PRETPARK|ZWEMBAD|SPORTCENTRUM|SPORTSCHOOL|FITNESS|GYM|TENNIS|TENNISVERENIGING|GOLFBAAN|KITE|KITESURF|KITESHOP|SURFSHOP|BOEKHANDEL|BOEKEN|LOTERIJ|BOWLING|ESCAPEROOM|CASINO|KARTBAAN|FESTIVAL|CONCERT|VOETBALVERENIGING|SPORTVERENIGING|HOCKEYCLUB|SCOUTING|MUZIEKSCHOOL|SPEELGOED|INTERTOYS|CULTUURKOEPEL|FILMHUIS|KLIMHAL|SAUNA|WELLNESS|THERMEN|HEALTH CLUB|HEALTHCLUB|SWIMGYM|LOOPGROEP|STADSSCHOUWBURG|ZAANTHEATER|OPERA|PHILHARMONIE|MUZIEKHANDEL|MUZIEKVERENIGING|CULTUURCENTRUM|KERMIS|TICKETS|TICKETINGPAYMENTS"),
        word("KLEDING", "MODE|FASHION|SCHOENEN|KLEDING|LINGERIE|JEANS|MENSWEAR|HERENMODE|DAMESMODE|KINDERKLEDING|BOETIEK|BOUTIQUE"),
        word("HUISTUIN", "TUINCENTRUM|BOUWMARKT|LOODGIETER|INSTALLATIEBEDRIJF|INSTALLATIETECHNIEK|SCHILDERSBEDRIJF|HOVENIER|KEUKENS|SANITAIR|VERFWINKEL|IJZERHANDEL|IJZERWAREN|WOONWINKEL|MEUBELEN|TUINMEUBELEN|GLASZETTER|STUKADOOR|TIMMERBEDRIJF|KLUSBEDRIJF|BOUWBEDRIJF|DAKDEKKER|SCHOORSTEENVEGER|GORDIJNEN|VLOEREN|TEGELS|KACHELS|KWEKERIJ|BLOEMBOLLEN|ZONWERING|PLANTENHANDEL|PLANTEN"),
        word("VERZORGING", "DROGIST|DROGISTERIJ|KAPPER|KAPPERS|KAPSALON|HAIR|HAIRSTYLING|HAARSTUDIO|BARBER|BARBERSHOP|SCHOONHEIDSSALON|SCHOONHEIDSSPECIALISTE|NAGELSTUDIO|NAILS|MASSAGE|PEDICURE|PARFUMERIE"),
        word("WINKELEN", "KRINGLOOP|KRINGLOOPWINKEL|RATAPLAN|ELECTRONIC|ELECTRONICS|ELEKTRONICA|ALLEKABELS|123INKT|123ACCU|WEBSHOP"),
        word("KLEDING", "SCHOENMAKERIJ|SCHOENMAKER|KLEERMAKER|STOMERIJ"),
        word("CADEAU", "BLOEMEN|BLOEMIST|BLOEMENHUIS|BLOEMENWINKEL|FLOWERS|CADEAUWINKEL|GIFTS"),
        word("GOEDDOEL", "COLLECTE|DONATIE|GOEDE DOELEN"),
        word("WONEN", "HYPOTHEEK|HYPOTHEKEN|VERENIGING VAN EIGENAREN|WONINGBOUWVERENIGING|ERFPACHT|SCHOONMAAKBEDRIJF|GLAZENWASSER|GEMEENTEBELASTING|GEMEENTEBELASTINGEN|WATERSCHAPSBELASTING"),
        word("SPAREN", "PENSIOEN|PENSIOENFONDS|LIJFRENTE|BELEGGINGSREKENING|SPAARREKENING"),
        // Vangnet: wat een gemeente incasseert zijn meestal de lokale lasten.
        start("WONEN", "GEMEENTE|GEM"),
    )

    private val wage = Regex("\\b(?:SALARIS|LOON|SALARY)\\b")
    private val benefit = Regex("^(?:SVB|UWV|DUO)(?: |$)")
    private val plate = Regex("(?<![A-Z0-9-])(?=[A-Z0-9-]*[A-Z])[A-Z0-9]{1,3}-[A-Z0-9]{2,3}-[A-Z0-9]{1,2}(?![A-Z0-9-])")
    private val bankFee = Regex("TARIFERING|PAKKET|KOSTEN|RENTE|BETAALPAS|CREDITCARD")

    /** Voorstel op grond van de tegenpartij (genormaliseerde [key]) en de ruwe omschrijving. */
    fun suggest(key: String, description: String, amount: BigDecimal): String {
        val text = description.uppercase()
        // De bank breekt woorden af; lange herkenningswoorden zoeken we daarom zonder spaties.
        val glued = text.filterNot(Char::isWhitespace)
        if (amount.signum() > 0) {
            if (wage.containsMatchIn(text) || glued.contains("SALARIS")) return "SALARIS"
            if (key.startsWith("BELASTINGDIENST") || benefit.containsMatchIn(key) ||
                listOf("TOESLAG", "TERUGGAAF", "KINDERBIJSLAG").any(glued::contains)) return "INKOMEN"
        }
        if (glued.contains("MOTORRIJTUIGENBELASTING")) return "VERVOER"
        // De Belastingdienst incasseert de wegenbelasting met alleen het kenteken en de periode erbij.
        if (key.startsWith("BELASTINGDIENST") && glued.contains("T/M") && plate.containsMatchIn(text)) return "VERVOER"
        if (key == "ABN AMRO") return if (text.startsWith("ABN AMRO BANK") || bankFee.containsMatchIn(glued)) "BANK" else ""
        // Een terugbetaling van een winkel hoort bij dezelfde categorie als de aankoop.
        return entries.firstOrNull { it.regex.containsMatchIn(key) }?.sys
            ?: if (glued.contains("HYPOTHEEK")) "WONEN" else ""
    }
}
