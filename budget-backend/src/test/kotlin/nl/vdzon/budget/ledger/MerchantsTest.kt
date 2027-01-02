package nl.vdzon.budget.ledger

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import java.math.BigDecimal

/** De omschrijvingen hieronder volgen de echte opmaak van de bank, met verzonnen namen. */
class MerchantsTest {
    /** Zoals de bank het aanlevert: elk veld op een nieuwe regel, afgebroken op 32 tekens, regels met een spatie aaneen. */
    private fun sepa(kind: String, vararg fields: Pair<String, String>): String =
        (listOf(kind) + fields.map { (label, value) -> "$label: $value".chunked(32).joinToString(" ") { it.trimEnd() } }).joinToString(" ")

    @Test
    fun `pinbetaling geeft de keten en de plaats`() {
        val m = Merchants.of("BCK*Jumbo-Stationsplein", "BEA, Betaalpas BCK*Jumbo-Stationsplein,PAS123 NR:AB123456, 02.06.26/18:06 UTRECHT")
        assertEquals(Merchant("JUMBO", "Jumbo", "Utrecht"), m)
        val g = Merchants.of("CCV*CHIROPRACTIE ZWOLL", "BEA, Google Pay CCV*CHIROPRACTIE ZWOLL NR:AB654321, 06.08.26/08:16 ZWOLLE KAARTNUMMER: **1234")
        assertEquals(Merchant("CHIROPRACTIE ZWOLL", "Chiropractie Zwoll", "Zwolle"), g)
        assertEquals("Gamma", Merchants.of("Gamma Utrecht (RPA)", "BEA,BETAALPAS Gamma Utrecht (RPA) NR:XY1234  ,27.03.26/16:16 UTRECHT, LAND: NLD KAARTNUMMER:**1234 TERUGBOEKING BEA-TRANSACTIE").name)
        assertEquals("Shell", Merchants.of("NL8420 Shell Portland", "BEA, Betaalpas NL8420 Shell Portland,PAS123 NR:AB1234, 02.06.26/18:06 RHOON").name)
    }

    @Test
    fun `ov-chipritten en geldopnames krijgen een vaste naam`() {
        assertEquals("OVpay", Merchants.of("NLOVLX5M6GE9LQQJWG", "BEA, Google Pay NLOVLX5M6GE9LQQJWG NR:XY12, 02.06.26/18:06 www.ovpay.nl KAARTNUMMER: **1234").name)
        val cash = Merchants.of("", "GEA, Betaalpas Geldmaat Dorpsstraat 1,PAS123 NR:123456, 13.02.26/18:30 Utrecht")
        assertEquals("Geldopname", cash.name)
        assertTrue(Knowledge.mixedByDefault(cash.key))
    }

    @Test
    fun `afgebroken naam wordt weer heel`() {
        // Midden in een woord afgebroken: de spatie is alleen de naad.
        val midden = sepa("SEPA Overboeking", "IBAN" to "NL00BANK0123456789", "Naam" to "Smit & Hoogendorp Belastingadviseurs", "Omschrijving" to "Factuur 2026-014")
        assertTrue(midden.contains("Belastin gadviseurs"))
        assertEquals("Smit & Hoogendorp Belastingadviseurs", Merchants.of("Smit & Hoogendorp Belast", midden).name)
        // Precies op een woordgrens afgebroken: de volgende regel begint met de spatie.
        val grens = sepa("SEPA Incasso algemeen doorlopend", "Naam" to "Hoogheemraadschap Hollands Noorderkwartier", "Omschrijving" to "Waterschapsbelasting")
        assertTrue(grens.contains("Hollands  Noorderkwartier"))
        assertEquals("Hoogheemraadschap Hollands Noorderkwartier", Merchants.of("Hoogheemraadschap Hollan", grens).name)
        // De spatie valt als laatste teken van de regel weg.
        val ervoor = sepa("SEPA Overboeking", "Naam" to "Stichting Vrienden van de Kerk")
        assertEquals("Stichting Vrienden van de Kerk", Merchants.of("Stichting Vrienden van d", ervoor).name)
    }

    @Test
    fun `afgebroken omschrijving wordt weer leesbaar zonder nummers`() {
        val text = sepa("SEPA Incasso algemeen doorlopend", "Incassant" to "NL00ZZZ000000000000", "Naam" to "BRAND NEW DAY BANK NV",
            "Machtiging" to "123456", "Omschrijving" to "Brand New Day Incasso 2025-12 - Pensioenrekening-beleggen - NL00BNDA0000000004", "IBAN" to "NL00ABNA0000000005")
        val m = Merchants.of("BRAND NEW DAY BANK NV", text)
        assertEquals("Brand New Day", m.name)
        assertEquals("Incasso 2025-12 - Pensioenrekening-beleggen", m.detail)
    }

    @Test
    fun `tikkie en betaalverzoek zijn betalingen aan een persoon`() {
        val uit = sepa("SEPA iDEAL", "IBAN" to "NL00ABNA0000000001", "BIC" to "ABNANL2A", "Naam" to "jansen via Tikkie",
            "Omschrijving" to "001100000001 0031900000000001 Etentje bij de tapasbar NL00INGB0000000002", "Kenmerk" to "23-11-2025 21:19 0031900000000001")
        val m = Merchants.of("jansen via Tikkie", uit)
        assertEquals(Merchant("JANSEN TIKKIE", "Jansen (Tikkie)", "Etentje bij de tapasbar"), m)
        assertTrue(Knowledge.mixedByDefault(m.key))

        val verzoek = sepa("SEPA iDEAL", "IBAN" to "NL00RABO0000000003", "Naam" to "C. Pietersen-de Groot via Rabo Betaalverzoek",
            "Omschrijving" to "NL00RABO0000000007 0020000000000002 C. Pietersen-de Groot.Koffie op het station. C. Pietersen-de Groot")
        val v = Merchants.of("C. Pietersen-de Groot vi", verzoek)
        assertEquals("C. Pietersen-de Groot (betaalverzoek)", v.name)
        assertEquals("Koffie op het station", v.detail)
        assertTrue(Knowledge.mixedByDefault(v.key))

        val binnen = sepa("SEPA Overboeking", "IBAN" to "NL00ABNA0000000001", "Naam" to "AAB INZ TIKKIE",
            "Omschrijving" to "Tikkie ID 001100000002, Pet, Van P. Pietersen eo M. de Boer, NL00RABO0000000006", "Kenmerk" to "1100000002")
        assertEquals(Merchant("TIKKIE", "Tikkie", "Pet · van P. Pietersen eo M. de Boer"), Merchants.of("AAB INZ TIKKIE", binnen))
    }

    @Test
    fun `betaaldienst achter de winkelnaam valt weg`() {
        val text = sepa("SEPA iDEAL", "Naam" to "Fietsenwinkel De Snelle Band B.V. via Stichting Mollie Payments", "Omschrijving" to "c0ffee1234567890abcdef12 Bestelling 5521")
        val m = Merchants.of("Fietsenwinkel De Snelle B", text)
        assertEquals("Fietsenwinkel De Snelle Band", m.name)
        assertFalse(Knowledge.mixedByDefault(m.key))
        assertEquals("Bestelling 5521", m.detail)
    }

    @Test
    fun `alleen een betaaldienst als naam - de winkel komt uit de omschrijving`() {
        val shop = Merchants.of("Stichting Mollie Payments", sepa("SEPA iDEAL", "Naam" to "Stichting Mollie Payments", "Omschrijving" to "Bestelling 12345 Kaaswinkel Gouda"))
        assertEquals("Kaaswinkel Gouda (via Mollie)", shop.name)
        val code = Merchants.of("Stichting Mollie Payments", sepa("SEPA iDEAL", "Naam" to "Stichting Mollie Payments", "Omschrijving" to "znQiA4LAKmMFt0oKYN Yw4bVCe"))
        assertEquals("Mollie", code.name)
        assertTrue(Knowledge.mixedByDefault(code.key))
    }

    @Test
    fun `schrijfwijze van namen`() {
        fun name(value: String) = Merchants.of(value, sepa("SEPA Overboeking", "Naam" to value)).name
        assertEquals("Voogd Voogd Verzekering", name("VOOGD VOOGD VERZEKERING"))
        assertEquals("J K vd Heuvel", name("j k vd heuvel"))
        assertEquals("NPO", name("NPO"))
        assertEquals("Vans", name("Vans Europe B.V."))
        assertEquals("Voogd & Voogd Verzekeringen", name("Voogd . Voogd Verzekeringen B.V."))
        assertEquals("ROYS", Merchants.of("Roy's", "BEA, Betaalpas Roy's,PAS123 NR:1, 02.06.26/18:06 UTRECHT").key)
    }

    @Test
    fun `eigen boekingen van de bank zijn bankkosten`() {
        val m = Merchants.of("", "ABN AMRO Bank N.V. Rekening                    1,90 Betaalpas                   1,50")
        assertEquals(Merchant("ABN AMRO", "ABN AMRO", "Rekening 1,90 Betaalpas 1,50"), m)
        assertEquals("BANK", Knowledge.suggest(m.key, "ABN AMRO Bank N.V. Rekening 1,90", BigDecimal("-3.40")))
    }

    @Test
    fun `zonder naam telt de omschrijving als naam`() {
        assertEquals(Merchant("CARD DELIVERY FEE", "Card Delivery Fee", ""), Merchants.of("", "Card Delivery Fee"))
        assertEquals("IDEAL TOP UP", Merchants.of("", "IDEAL Top-Up").key)
        assertEquals("Bakkerij Smit", Merchants.of("Bakkerij Smit", "Card Payment").name)
        assertEquals(Merchant("ONBEKEND", "Onbekend", ""), Merchants.of("", ""))
        assertEquals("ONBEKEND", Merchants.of("", sepa("SEPA Overboeking", "IBAN" to "NL00TEST0123456789")).key)
    }

    @Test
    fun `voorstellen van de ingebouwde herkenning`() {
        fun suggest(key: String, description: String = "", amount: String = "-10") = Knowledge.suggest(key, description, BigDecimal(amount))
        assertEquals("BOODSCHAPPEN", suggest("JUMBO"))
        assertEquals("VERVOER", suggest("GEM UTRECHT PARK"))
        assertEquals("WONEN", suggest("GEMEENTE UTRECHT"))
        assertEquals("UITETEN", suggest("MCDONALDS"))
        assertEquals("GOEDDOEL", suggest("STICHTING CORDAID"))
        assertEquals("", suggest("DIRK JANSEN"))
        // Wegenbelasting: alleen het kenteken en de periode, door de bank afgebroken.
        assertEquals("VERVOER", suggest("BELASTINGDIENST", "Omschrijving: AB-123-C 01-10-202 6 t/m 31-10-2026 MEER INFO WWW.B ELASTINGDIENST.NL"))
        assertEquals("BELASTING", suggest("BELASTINGDIENST", "Omschrijving: Betalingskenmerk 1234 5678 9012 3456"))
        assertEquals("INKOMEN", suggest("BELASTINGDIENST", "TEVEELBET. NR. 191", "250"))
        assertEquals("SALARIS", suggest("WERKGEVER", "Omschrijving: Salaris mei 2026", "3000"))
        assertEquals("WONEN", suggest("A JANSEN", "Omschrijving: Rente hypot heek 2025"))
    }

    @Test
    fun `op een creditcardafschrift staat het bedrijf voor het sterretje`() {
        fun card(merchant: String, place: String = "DUBLIN", country: String = "IRL", foreign: String = "") = Merchants.ofCard(merchant, place, country, foreign)
        // Het bedrijf is de tegenpartij; wat je kocht staat in de toelichting, een los kenmerk valt weg.
        assertEquals(Merchant("GOOGLE", "Google", "Creditcard, Cloud, Dublin IRL"), card("GOOGLE *CLOUD AB12CD"))
        assertEquals(Merchant("GOOGLE", "Google", "Creditcard, Google One, Dublin IRL"), card("GOOGLE*GOOGLE ONE"))
        assertEquals(Merchant("GOOGLE", "Google", "Creditcard, Dublin IRL"), card("GOOGLE*AB12CD34"))
        assertEquals("Amazon", card("AMZN MKTP NL*AB12CD34E", "LUXEMBOURG", "LUX").name)
        assertEquals(Merchant("PROEFBEDRIJF", "Proefbedrijf", "Creditcard, Premium, USA, 10,00 USD"), card("PROEFBEDRIJF * PREMIUM", "", "USA", "10,00 USD"))
        // Een telefoonnummer of postcode in de kolom voor de plaats is geen plaats.
        assertEquals("Creditcard, Cloud, IRL", card("GOOGLE *CLOUD AB12CD", "8005551234").detail)
        // Bij een betaaldienst is de winkel juist het tweede deel.
        assertEquals("Proefwinkel", card("PAYPAL *PROEFWINKEL", "AMSTERDAM", "NLD").name)
        assertEquals("Koffiebar Test", card("SUMUP *KOFFIEBAR TEST", "UTRECHT", "NLD").name)
        // Zonder sterretje werkt het als bij de bank: ketens krijgen hun gewone naam.
        assertEquals(Merchant("NETFLIX", "Netflix", "Creditcard, Amsterdam NLD"), card("NETFLIX.COM", "AMSTERDAM", "NLD"))
        assertEquals(Merchant("APPLE", "Apple", "Creditcard, Cork IRL"), card("APPLE.COM/BILL", "CORK"))
        assertEquals("Creditcard, San Francisco USA", card("PROEFBEDRIJF", "SAN FRANCISCO", "USA").detail)
    }
}
