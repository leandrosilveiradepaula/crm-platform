'use client';

import { useState } from 'react';
import { type Product } from '@/types/product';
import { ProductCard } from '@/components/products/ProductCard';
import { ProductsTable } from '@/components/products/ProductsTable';
import { Button } from '@/components/ui/button';
import { ThemeInput, ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { Plus, Search, Download, Package, Layers, Shield, Tag } from 'lucide-react';
import { deleteProduct, duplicateProduct } from '@/app/(dashboard)/products/actions';
import { useRouter } from 'next/navigation';
import { ProductFormModal } from '@/components/products/ProductFormModal';
import { ViewToggle, type ViewMode } from '@/components/ui/ViewToggle';
import { invalidateProductsCache } from '@/hooks/useProducts';
import { PageHeader } from '@/components/layout/PageHeader';
import { StatsGrid, type StatItem } from '@/components/layout/StatsGrid';
import { FilterBar } from '@/components/layout/FilterBar';
import { DirectoryResults } from '@/components/layout/DirectoryResults';
import { PremiumEmptyState } from '@/components/ui/PremiumEmptyState';
import { useVocabulary } from '@/components/providers/VocabularyProvider';

interface ProductsClientPageProps {
    initialProducts: Product[];
    manufacturers: { id: string, name: string }[];
}

export default function ProductsClientPage({ initialProducts, manufacturers }: ProductsClientPageProps) {
    const vocabulary = useVocabulary();
    const router = useRouter();
    const [searchTerm, setSearchTerm] = useState('');
    const [filterBrand, setFilterBrand] = useState('all');
    const [filterCategory, setFilterCategory] = useState('all');
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingProduct, setEditingProduct] = useState<Product | null>(null);
    const [view, setView] = useState<ViewMode>('cards');

    const filteredProducts = initialProducts.filter(p => {
        const matchesSearch = (p.name || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
            (p.sku || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
            (p.brand || '').toLowerCase().includes(searchTerm.toLowerCase());
        const matchesBrand = filterBrand === 'all' || p.brand === filterBrand;
        const matchesCategory = filterCategory === 'all' || p.category === filterCategory;
        return matchesSearch && matchesBrand && matchesCategory;
    });

    const existingBrands = Array.from(new Set(initialProducts.map(p => p.brand).filter(Boolean))).sort();
    const existingCategories = Array.from(new Set(initialProducts.map(p => p.category).filter(Boolean))).sort();

    // Build a map of category -> unique subcategories already saved in the DB
    const existingSubcategories: Record<string, string[]> = {};
    initialProducts.forEach(p => {
        if (p.category && p.subcategory) {
            if (!existingSubcategories[p.category]) existingSubcategories[p.category] = [];
            if (!existingSubcategories[p.category].includes(p.subcategory)) {
                existingSubcategories[p.category].push(p.subcategory);
            }
        }
    });

    const handleDelete = async (id: string) => {
        if (confirm('Tem certeza que deseja excluir este produto?')) {
            await deleteProduct(id);
            invalidateProductsCache();
            router.refresh();
        }
    };

    const handleDuplicate = async (product: Product) => {
        const result = await duplicateProduct(product.id);
        if (result.success) {
            invalidateProductsCache();
            router.refresh();
        } else {
            alert(result.error);
        }
    };

    const handleEdit = (product: Product) => {
        setEditingProduct(product);
        setIsModalOpen(true);
    };

    const handleCreate = () => {
        setEditingProduct(null);
        setIsModalOpen(true);
    };
    
    const stats: StatItem[] = [
        {
            label: "Total no Catálogo",
            value: initialProducts.length,
            description: "Itens cadastrados",
            icon: Package,
            color: "text-primary",
            gradient: "from-primary/5 to-white dark:from-primary/10",
            border: "border-primary/10"
        },
        {
            label: "Categorias",
            value: existingCategories.length,
            description: "Segmentação técnica",
            icon: Layers,
            color: "text-info dark:text-info",
            gradient: "from-info-subtle to-white dark:from-info/20",
            border: "border-info dark:border-info/50"
        },
        {
            label: vocabulary.manufacturerPlural,
            value: existingBrands.length,
            description: "Cadastrados no catálogo",
            icon: Shield,
            color: "text-success-readable dark:text-success-readable",
            gradient: "from-success-subtle to-white dark:from-success/20",
            border: "border-success dark:border-success/50"
        },
        {
            label: "Média p/ Cat.",
            value: existingCategories.length > 0 
                ? (initialProducts.length / existingCategories.length).toFixed(1) 
                : '0.0',
            description: "Produtos por categoria",
            icon: Tag,
            color: "text-warning-readable dark:text-warning-readable",
            gradient: "from-warning-subtle to-white dark:from-warning/20",
            border: "border-warning dark:border-warning/50"
        }
    ];

    return (
        <div className="space-y-6 pb-10">
            {/* Header */}
            <PageHeader 
                title="Catálogo de Produtos" 
                description="Gerencie o portfólio de produtos, licenças e serviços."
            >
                <div className="flex flex-wrap gap-2">
                    <Button variant="outline">
                        <Download />
                        Exportar CSV
                    </Button>
                    <Button size="lg" onClick={handleCreate}>
                        <Plus />
                        Novo Produto
                    </Button>
                </div>
            </PageHeader>
            
            <StatsGrid items={stats} />
            
            <FilterBar>
                <div className="relative flex-1 w-full group">
                    <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground group-focus-within:text-primary transition-colors" />
                    <ThemeInput
                        aria-label="Buscar produtos"
                        placeholder={`Buscar por nome, ${vocabulary.productCodeShort.toLowerCase()} ou ${vocabulary.manufacturer.toLowerCase()}...`}
                        className="h-10 w-full pl-11"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                    />
                </div>
                <div className="flex w-full min-w-0 flex-wrap items-center gap-2 md:w-auto">
                    <ThemeSelect
                        aria-label="Filtrar produtos por marca"
                        value={filterBrand}
                        onChange={e => setFilterBrand(e.target.value)}
                        className="h-10 min-w-0 flex-1 basis-[8rem] md:w-auto md:flex-none"
                    >
                        <option value="all">Marca: Todas</option>
                        {existingBrands.map(brand => (
                            <option key={brand} value={brand || ''}>{brand}</option>
                        ))}
                    </ThemeSelect>

                    <ThemeSelect
                        aria-label="Filtrar produtos por categoria"
                        value={filterCategory}
                        onChange={e => setFilterCategory(e.target.value)}
                        className="h-10 min-w-0 flex-1 basis-[8rem] md:w-auto md:flex-none"
                    >
                        <option value="all">Categoria: Todas</option>
                        {existingCategories.map(cat => (
                            <option key={cat} value={cat || ''}>{cat}</option>
                        ))}
                    </ThemeSelect>

                    <ViewToggle view={view} onViewChange={setView} />
                </div>
            </FilterBar>

            {/* Grid / Table */}
            <DirectoryResults
                shown={filteredProducts.length}
                total={initialProducts.length}
                hasFilters={searchTerm !== '' || filterBrand !== 'all' || filterCategory !== 'all'}
                onReset={() => { setSearchTerm(''); setFilterBrand('all'); setFilterCategory('all'); }}
                resetLabel="Limpar filtros de produtos"
            />

            {filteredProducts.length > 0 && (view === 'cards' ? (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                    {filteredProducts.map(product => (
                        <ProductCard
                            key={product.id}
                            product={product}
                            onEdit={handleEdit}
                            onDelete={handleDelete}
                            onDuplicate={handleDuplicate}
                        />
                    ))}
                </div>
            ) : (
                <ProductsTable
                    products={filteredProducts}
                    onEdit={handleEdit}
                    onDelete={handleDelete}
                    onDuplicate={handleDuplicate}
                />
            ))}

            {filteredProducts.length === 0 && (
                <PremiumEmptyState
                    icon={Package}
                    title="Nenhum produto encontrado"
                    description="Não encontramos produtos com os filtros aplicados. Tente ajustar sua busca."
                    variant="default"
                />
            )}

            <ProductFormModal
                open={isModalOpen}
                onOpenChange={setIsModalOpen}
                product={editingProduct}
                existingBrands={existingBrands}
                existingCategories={existingCategories}
                existingSubcategories={existingSubcategories}
                registeredManufacturers={manufacturers}
            />
        </div>
    );
}
